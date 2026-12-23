#!/usr/bin/env node
'use strict';

const path = require('path');
const { spawn } = require('child_process');

class UserError extends Error {
    constructor(message) {
        super(message);
        this.name = 'UserError';
        this.userMessage = message;
    }
}

class CancelledError extends Error {
    constructor(message = 'Загрузка отменена') {
        super(message);
        this.name = 'CancelledError';
        this.isCancelled = true;
        this.userMessage = message;
    }
}

function killProcessTree(child, signal = 'SIGKILL') {
    if (!child || child.exitCode !== null) return;
    if (process.platform === 'win32') {
        try {
            const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
                windowsHide: true,
                stdio: 'ignore'
            });
            killer.on('error', () => {
                try {
                    child.kill();
                } catch {
                    // ignore
                }
            });
        } catch {
            try {
                child.kill();
            } catch {
                // ignore
            }
        }
        return;
    }
    try {
        process.kill(-child.pid, signal);
    } catch {
        try {
            child.kill(signal);
        } catch {
            // ignore
        }
    }
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function runProcess(bin, args, options = {}) {
    const {
        cwd,
        timeoutMs = 0,
        onLine = null,
        env = process.env,
        maxBuffer = 32 * 1024 * 1024,
        signal = null
    } = options;
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            reject(new CancelledError());
            return;
        }
        let child;
        try {
            child = spawn(bin, args, {
                cwd,
                env,
                windowsHide: true,
                detached: process.platform !== 'win32',
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } catch (err) {
            reject(err);
            return;
        }
        let stdout = '';
        let stderr = '';
        let settled = false;
        let aborted = false;
        let stdoutLine = '';
        let stderrLine = '';
        let timer = null;

        const cleanup = () => {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            if (signal) signal.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
            if (settled) return;
            aborted = true;
            killProcessTree(child, 'SIGKILL');
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        if (timeoutMs) {
            timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                cleanup();
                killProcessTree(child, 'SIGKILL');
                reject(
                    new Error(
                        `Превышено время ожидания (${Math.round(timeoutMs / 1000)} с): ${path.basename(bin)}`
                    )
                );
            }, timeoutMs);
        }

        const emitLines = (chunk, isErr) => {
            const text = chunk.toString('utf8');
            if (isErr) {
                stderr += text;
                if (stderr.length > maxBuffer) stderr = stderr.slice(-maxBuffer);
            } else {
                stdout += text;
                if (stdout.length > maxBuffer) stdout = stdout.slice(-maxBuffer);
            }
            if (!onLine) return;
            let current = isErr ? stderrLine : stdoutLine;
            const merged = current + text;
            const parts = merged.split(/\r\n|\n|\r/);
            current = parts.pop() || '';
            for (const line of parts) {
                if (line) onLine(line, isErr);
            }
            if (isErr) stderrLine = current;
            else stdoutLine = current;
        };

        child.stdout.on('data', (chunk) => emitLines(chunk, false));
        child.stderr.on('data', (chunk) => emitLines(chunk, true));
        child.on('error', (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (aborted) reject(new CancelledError());
            else reject(new Error(`Не удалось запустить ${path.basename(bin)}: ${err.message}`));
        });
        child.on('close', (code, killSignal) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (aborted) {
                reject(new CancelledError());
                return;
            }
            if (onLine) {
                for (const [line, isErr] of [
                    [stdoutLine, false],
                    [stderrLine, true]
                ]) {
                    if (line) onLine(line, isErr);
                }
            }
            if (code === 0) {
                resolve({ stdout, stderr });
            } else {
                const tail = (stderr || stdout).trim().split(/\r?\n/).slice(-4).join(' | ');
                reject(
                    new Error(
                        `${path.basename(bin)} завершился с кодом ${code ?? killSignal}: ${tail || 'без вывода'}`
                    )
                );
            }
        });
    });
}

function parseTimecode(value) {
    const match = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(String(value || '').trim());
    if (!match) return null;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function parseFfmpegProgressLine(line) {
    const text = String(line || '').trim();
    if (text.startsWith('out_time_us=') || text.startsWith('out_time_ms=')) {
        const micro = Number(text.slice(text.indexOf('=') + 1));
        if (Number.isFinite(micro)) return { seconds: micro / 1_000_000 };
        return null;
    }
    if (text.startsWith('out_time=')) {
        const seconds = parseTimecode(text.slice('out_time='.length));
        return seconds === null ? null : { seconds };
    }
    if (text.startsWith('speed=')) {
        const raw = text.slice('speed='.length).trim();
        if (!raw || raw === 'N/A') return { speed: null };
        const match = /^([\d.]+)x$/.exec(raw);
        return { speed: match ? Number(match[1]) : null };
    }
    return null;
}

async function probeMedia(config, file, signal = null) {
    const { stdout } = await runProcess(
        config.ffprobeBin,
        ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
        { timeoutMs: 120000, signal }
    );
    let data;
    try {
        data = JSON.parse(stdout);
    } catch {
        throw new UserError('Не удалось прочитать метаданные видео (ffprobe)');
    }
    const streams = Array.isArray(data.streams) ? data.streams : [];
    const video = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
    if (!video) throw new UserError('Файл не содержит видеодорожки');
    const audio = streams.find((s) => s.codec_type === 'audio') || null;
    let duration = Number(data.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) duration = Number(video.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
        throw new UserError('Не удалось определить длительность видео');
    }
    return {
        durationSec: duration,
        width: Number(video.width) || null,
        height: Number(video.height) || null,
        hasAudio: Boolean(audio),
        videoCodec: video.codec_name || null,
        audioCodec: audio ? audio.codec_name || null : null,
        pixFmt: video.pix_fmt || null
    };
}

function buildTranscodeArgs({ source, output, maxHeight = 1080, profile = {} }) {
    const height = Math.max(144, Number(profile.maxHeight || maxHeight) || 1080);
    const preset = profile.preset || 'veryfast';
    const crf = Number.isFinite(Number(profile.crf)) ? Number(profile.crf) : 21;
    const audioBitrate = profile.audioBitrate || '192k';
    const audioChannels = Number(profile.audioChannels) || 2;
    const filter = `scale=w='min(iw,1920)':h='min(ih,${height})':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
    return [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        source,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-sn',
        '-dn',
        '-vf',
        filter,
        '-c:v',
        'libx264',
        '-preset',
        preset,
        '-crf',
        String(crf),
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        audioBitrate,
        '-ac',
        String(audioChannels),
        '-movflags',
        '+faststart',
        '-max_muxing_queue_size',
        '1024',
        '-progress',
        'pipe:1',
        '-nostats',
        output
    ];
}

async function transcodeVideo(
    config,
    { source, output, durationSec, onProgress, onLine = null, signal = null, profile = {} }
) {
    const args = buildTranscodeArgs({ source, output, maxHeight: config.maxHeight, profile });
    await runProcess(config.ffmpegBin, args, {
        timeoutMs: config.ffmpegTimeoutMs,
        signal,
        onLine: (line, isErr) => {
            if (onLine) {
                try {
                    onLine(line, isErr);
                } catch {
                    // ignore callback errors
                }
            }
            if (!onProgress) return;
            const parsed = parseFfmpegProgressLine(line);
            if (parsed && parsed.seconds !== undefined && parsed.seconds !== null && durationSec > 0) {
                onProgress(clamp((parsed.seconds / durationSec) * 100, 0, 99));
            }
        }
    });
}

function encodingProfileFromConfig(config) {
    return {
        maxHeight: config.maxHeight,
        preset: 'veryfast',
        crf: 21,
        audioBitrate: '192k',
        audioChannels: 2,
        videoCodec: 'libx264',
        audioCodec: 'aac',
        pixFmt: 'yuv420p',
        container: 'mp4',
        faststart: true
    };
}

module.exports = {
    UserError,
    CancelledError,
    killProcessTree,
    clamp,
    runProcess,
    parseTimecode,
    parseFfmpegProgressLine,
    probeMedia,
    buildTranscodeArgs,
    transcodeVideo,
    encodingProfileFromConfig
};
