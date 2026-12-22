#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { loadConfig } = require('./config');
const { openDb } = require('./db');
const { freeDiskBytes, moveFile, absFromData } = require('./media');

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
                reject(new Error(`Превышено время ожидания (${Math.round(timeoutMs / 1000)} с): ${path.basename(bin)}`));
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
                reject(new Error(`${path.basename(bin)} завершился с кодом ${code ?? killSignal}: ${tail || 'без вывода'}`));
            }
        });
    });
}

function parseTimecode(value) {
    const match = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(String(value || '').trim());
    if (!match) return null;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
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
    let duration = Number(data.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) duration = Number(video.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
        throw new UserError('Не удалось определить длительность видео');
    }
    return {
        durationSec: duration,
        width: Number(video.width) || null,
        height: Number(video.height) || null,
        hasAudio: streams.some((s) => s.codec_type === 'audio')
    };
}

async function transcodeVideo(config, { source, output, durationSec, onProgress, signal = null }) {
    const filter = `scale=w='min(iw,1920)':h='min(ih,${config.maxHeight})':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
    const args = [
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
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-max_muxing_queue_size',
        '1024',
        '-progress',
        'pipe:1',
        '-nostats',
        output
    ];
    await runProcess(config.ffmpegBin, args, {
        timeoutMs: config.ffmpegTimeoutMs,
        signal,
        onLine: (line) => {
            if (!onProgress) return;
            let seconds = null;
            if (line.startsWith('out_time_us=') || line.startsWith('out_time_ms=')) {
                const micro = Number(line.slice(line.indexOf('=') + 1));
                if (Number.isFinite(micro)) seconds = micro / 1_000_000;
            } else if (line.startsWith('out_time=')) {
                seconds = parseTimecode(line.slice('out_time='.length));
            }
            if (seconds !== null && durationSec > 0) {
                onProgress(clamp((seconds / durationSec) * 100, 0, 99));
            }
        }
    });
}

function ytBaseArgs(config) {
    const args = ['--no-playlist', '--no-warnings', '--no-color'];
    if (config.ytdlpProxy) args.push('--proxy', config.ytdlpProxy);
    if (config.ytdlpCookiesFile) args.push('--cookies', config.ytdlpCookiesFile);
    if (config.ytdlpForceIpv6) args.push('--force-ipv6');
    if (config.ytdlpForceIpv4) args.push('--force-ipv4');
    if (
        config.ffmpegBin &&
        (path.isAbsolute(config.ffmpegBin) || config.ffmpegBin.includes('/') || config.ffmpegBin.includes('\\'))
    ) {
        args.push('--ffmpeg-location', path.dirname(config.ffmpegBin));
    }
    return args;
}

function mapYoutubeError(err, config) {
    let text = String(err?.message || err || '');
    if (config.ytdlpProxy) text = text.split(config.ytdlpProxy).join('***');
    if (config.ytdlpCookiesFile) text = text.split(config.ytdlpCookiesFile).join('***');
    const lower = text.toLowerCase();
    if (lower.includes('sign in to confirm') || lower.includes("you're not a bot") || lower.includes('cookies')) {
        return new UserError('YouTube требует подтверждения (проверка «не бот»). Настройте YTDLP_COOKIES_FILE или прокси.');
    }
    if (lower.includes('private video')) return new UserError('Видео приватное и недоступно для загрузки.');
    if (lower.includes('video unavailable') || lower.includes('this video is unavailable')) {
        return new UserError('Видео недоступно на YouTube (удалено или ограничено).');
    }
    if (lower.includes('age') && lower.includes('confirm')) {
        return new UserError('Видео имеет возрастное ограничение. Нужны cookies для yt-dlp.');
    }
    const tail = text.replace(/\s+/g, ' ').trim().slice(0, 600);
    return new Error(`Ошибка yt-dlp: ${tail}`);
}

async function downloadYoutube(config, url, workDir, { onProgress, onMeta, signal = null }) {
    let info;
    try {
        const { stdout } = await runProcess(
            config.ytdlpBin,
            [...ytBaseArgs(config), '--skip-download', '--dump-single-json', url],
            { timeoutMs: 180000, maxBuffer: 64 * 1024 * 1024, signal }
        );
        const trimmed = stdout.trim();
        try {
            info = JSON.parse(trimmed);
        } catch {
            const lastBrace = trimmed.lastIndexOf('\n{');
            info = JSON.parse(lastBrace >= 0 ? trimmed.slice(lastBrace + 1) : trimmed);
        }
    } catch (err) {
        if (err && err.isCancelled) throw err;
        throw mapYoutubeError(err, config);
    }

    if (!info || typeof info !== 'object') throw new UserError('Не удалось получить данные ролика YouTube');
    if (info.has_drm) throw new UserError('Видео защищено DRM и не может быть загружено.');
    if (info.is_live === true || ['is_live', 'is_upcoming', 'post_live'].includes(info.live_status)) {
        throw new UserError('Прямые эфиры и премьеры YouTube не поддерживаются. Используйте обычный видеоролик.');
    }
    const durationSec = Number(info.duration);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
        throw new UserError('Не удалось определить длительность ролика YouTube. Прямые эфиры не поддерживаются.');
    }

    if (onMeta) {
        onMeta({
            title: typeof info.title === 'string' && info.title.trim() ? info.title.trim().slice(0, 120) : null,
            durationSec
        });
    }

    fs.rmSync(workDir, { recursive: true, force: true });
    fs.mkdirSync(workDir, { recursive: true });

    const format = `bv*[height<=${config.maxHeight}][ext=mp4]+ba[ext=m4a]/b[height<=${config.maxHeight}][ext=mp4]/bv*[height<=${config.maxHeight}]+ba/b[height<=${config.maxHeight}]/b`;
    const args = [
        ...ytBaseArgs(config),
        '--newline',
        '--progress',
        '-f',
        format,
        '--merge-output-format',
        'mp4',
        '--write-thumbnail',
        '--convert-thumbnails',
        'jpg',
        '-o',
        path.join(workDir, 'source.%(ext)s'),
        url
    ];
    try {
        await runProcess(config.ytdlpBin, args, {
            timeoutMs: config.ytdlpTimeoutMs,
            signal,
            onLine: (line) => {
                if (!onProgress) return;
                const match = /(\d+(?:\.\d+)?)%/.exec(line);
                if (match) onProgress(Number(match[1]));
            }
        });
    } catch (err) {
        if (err && err.isCancelled) throw err;
        throw mapYoutubeError(err, config);
    }

    const files = fs.readdirSync(workDir);
    const imageExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);
    const skipExts = new Set(['.part', '.ytdl', '.json', '.tmp']);
    let source = null;
    let sourceSize = -1;
    let thumbnail = null;
    for (const name of files) {
        const full = path.join(workDir, name);
        if (!fs.statSync(full).isFile()) continue;
        const ext = path.extname(name).toLowerCase();
        if (imageExts.has(ext)) {
            if (!thumbnail && name.startsWith('source')) thumbnail = full;
            continue;
        }
        if (skipExts.has(ext)) continue;
        const size = fs.statSync(full).size;
        if (size > sourceSize) {
            source = full;
            sourceSize = size;
        }
    }
    if (!source) throw new UserError('yt-dlp не сохранил видеофайл');
    if (!thumbnail) {
        const anyImage = files.find((n) => imageExts.has(path.extname(n).toLowerCase()));
        if (anyImage) thumbnail = path.join(workDir, anyImage);
    }
    return { source, thumbnail, durationSec };
}

async function makePosterFromImage(config, image, output, signal = null) {
    try {
        await runProcess(
            config.ffmpegBin,
            ['-hide_banner', '-loglevel', 'error', '-y', '-i', image, '-vf', "scale='min(1280,iw)':-2", '-frames:v', '1', '-q:v', '3', output],
            { timeoutMs: 60000, signal }
        );
        return fs.existsSync(output) && fs.statSync(output).size > 0;
    } catch (err) {
        if (err && err.isCancelled) throw err;
        return false;
    }
}

async function makePosterFromVideo(config, video, output, durationSec, signal = null) {
    try {
        const seek = Math.max(0, Math.min(2, (Number(durationSec) || 10) * 0.1));
        await runProcess(
            config.ffmpegBin,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-y',
                '-ss',
                String(seek),
                '-i',
                video,
                '-frames:v',
                '1',
                '-vf',
                "scale='min(1280,iw)':-2",
                '-q:v',
                '3',
                output
            ],
            { timeoutMs: 60000, signal }
        );
        return fs.existsSync(output) && fs.statSync(output).size > 0;
    } catch (err) {
        if (err && err.isCancelled) throw err;
        return false;
    }
}

function redactMessage(message, config) {
    let text = String(message || 'Неизвестная ошибка');
    for (const secret of [config.ytdlpProxy, config.ytdlpCookiesFile]) {
        if (secret) text = text.split(secret).join('***');
    }
    return text.replace(/\s+/g, ' ').trim().slice(0, 1000);
}

function isJobCancelled(db, id) {
    try {
        const row = db.prepare('SELECT cancel_requested FROM media WHERE id = ?').get(id);
        return !row || Boolean(row.cancel_requested);
    } catch {
        return false;
    }
}

function cleanupJobDirs(config, id) {
    for (const dir of [path.join(config.workDir, String(id)), path.join(config.mediaDir, String(id))]) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch {
            // ignore
        }
    }
}

async function processMediaJob(config, db, row, logger = console, signal = null) {
    const id = row.id;
    const workDir = path.join(config.workDir, String(id));
    const outDir = path.join(config.mediaDir, String(id));
    let lastProgress = -1;
    const throwIfCancelled = () => {
        if ((signal && signal.aborted) || isJobCancelled(db, id)) throw new CancelledError();
    };
    const setProgress = (value) => {
        const p = clamp(Math.round(value), 0, 99);
        if (p === lastProgress) return;
        lastProgress = p;
        db.prepare('UPDATE media SET progress = ?, updated_at = ? WHERE id = ?').run(p, Date.now(), id);
    };
    const updateMeta = (fields) => {
        const keys = Object.keys(fields);
        if (!keys.length) return;
        db.prepare(
            `UPDATE media SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`
        ).run(...keys.map((k) => fields[k]), Date.now(), id);
    };

    const isUpload = row.source_type === 'upload';
    try {
        throwIfCancelled();
        let source = null;
        let thumbnail = null;
        let infoDuration = Number(row.duration_sec) || 0;

        if (isUpload) {
            if (!row.source_path) throw new UserError('Исходный файл загрузки не найден');
            source = absFromData(config, row.source_path);
            if (!fs.existsSync(source)) throw new UserError('Исходный файл загрузки не найден. Загрузите файл заново.');
            fs.mkdirSync(workDir, { recursive: true });
        } else {
            if (!row.source_url) throw new UserError('Не указана ссылка на YouTube');
            setProgress(1);
            const downloaded = await downloadYoutube(config, row.source_url, workDir, {
                onProgress: (percent) => setProgress(1 + (clamp(percent, 0, 100) / 100) * 49),
                onMeta: ({ title, durationSec }) => {
                    infoDuration = durationSec;
                    const fields = { duration_sec: durationSec };
                    if (row.title_auto && title) fields.title = title;
                    updateMeta(fields);
                },
                signal
            });
            source = downloaded.source;
            thumbnail = downloaded.thumbnail;
            infoDuration = downloaded.durationSec;
        }
        throwIfCancelled();

        const sourceStat = fs.statSync(source);
        const reserve = config.minFreeDiskMb * 1024 * 1024;
        if (freeDiskBytes(config.dataDir) < reserve + sourceStat.size) {
            throw new UserError('Недостаточно свободного места на сервере для обработки видео');
        }

        const probe = await probeMedia(config, source, signal);
        const durationSec = probe.durationSec || infoDuration;
        updateMeta({ duration_sec: durationSec, width: probe.width, height: probe.height });
        setProgress(50);
        throwIfCancelled();

        fs.mkdirSync(outDir, { recursive: true });
        const tempOutput = path.join(workDir, 'playback.mp4');
        await transcodeVideo(config, {
            source,
            output: tempOutput,
            durationSec,
            onProgress: (p) => setProgress(50 + (clamp(p, 0, 100) / 100) * 49),
            signal
        });
        throwIfCancelled();
        if (!fs.existsSync(tempOutput) || fs.statSync(tempOutput).size === 0) {
            throw new Error('ffmpeg не создал итоговый файл');
        }
        const finalProbe = await probeMedia(config, tempOutput, signal);

        const tempPoster = path.join(workDir, 'poster.jpg');
        let hasPoster = false;
        if (thumbnail) hasPoster = await makePosterFromImage(config, thumbnail, tempPoster, signal);
        if (!hasPoster) hasPoster = await makePosterFromVideo(config, tempOutput, tempPoster, finalProbe.durationSec, signal);
        throwIfCancelled();

        const finalPlayback = path.join(outDir, 'playback.mp4');
        moveFile(tempOutput, finalPlayback);
        let posterFile = null;
        if (hasPoster) {
            moveFile(tempPoster, path.join(outDir, 'poster.jpg'));
            posterFile = `${id}/poster.jpg`;
        } else {
            try {
                fs.rmSync(path.join(outDir, 'poster.jpg'), { force: true });
            } catch {
                // ignore
            }
        }

        const finalInfo = db
            .prepare(
                `UPDATE media SET
                    status = 'ready', progress = 100, error = NULL, playback_file = ?, poster_file = ?,
                    duration_sec = ?, width = ?, height = ?, size_bytes = ?, source_path = NULL,
                    source_url = ?, cancel_requested = 0, updated_at = ?
                 WHERE id = ? AND status = 'processing' AND cancel_requested = 0`
            )
            .run(
                `${id}/playback.mp4`,
                posterFile,
                finalProbe.durationSec,
                finalProbe.width,
                finalProbe.height,
                fs.statSync(finalPlayback).size,
                isUpload ? null : row.source_url,
                Date.now(),
                id
            );
        if (finalInfo.changes === 0) throw new CancelledError();
        fs.rmSync(workDir, { recursive: true, force: true });
        logger.log(`[worker] Готово: #${id} "${row.title}"`);
        return true;
    } catch (err) {
        const cancelled = Boolean((err && err.isCancelled) || (signal && signal.aborted) || isJobCancelled(db, id));
        if (cancelled) {
            cleanupJobDirs(config, id);
            try {
                db.prepare("DELETE FROM media WHERE id = ? AND status = 'processing'").run(id);
            } catch (dbErr) {
                logger.error(`[worker] Не удалось удалить отменённую задачу #${id}: ${dbErr.message}`);
            }
            logger.log(`[worker] Загрузка #${id} отменена`);
            return 'cancelled';
        }
        const message = redactMessage(err?.userMessage || err?.message || String(err), config);
        try {
            db.prepare("UPDATE media SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(
                message,
                Date.now(),
                id
            );
        } catch (dbErr) {
            logger.error(`[worker] Не удалось сохранить ошибку #${id}: ${dbErr.message}`);
        }
        if (isUpload) {
            try {
                if (fs.existsSync(workDir)) {
                    const keepName = row.source_path ? path.basename(row.source_path) : null;
                    for (const entry of fs.readdirSync(workDir)) {
                        if (entry === keepName) continue;
                        fs.rmSync(path.join(workDir, entry), { recursive: true, force: true });
                    }
                }
            } catch {
                // ignore cleanup errors
            }
        } else {
            try {
                fs.rmSync(workDir, { recursive: true, force: true });
            } catch {
                // ignore
            }
        }
        logger.error(`[worker] Ошибка #${id}: ${message}`);
        return false;
    }
}

function claimNext(db) {
    const tx = db.transaction(() => {
        const row = db
            .prepare("SELECT * FROM media WHERE status = 'queued' AND cancel_requested = 0 ORDER BY id ASC LIMIT 1")
            .get();
        if (!row) return null;
        db.prepare("UPDATE media SET status = 'processing', progress = 0, error = NULL, updated_at = ? WHERE id = ?").run(
            Date.now(),
            row.id
        );
        return db.prepare('SELECT * FROM media WHERE id = ?').get(row.id);
    });
    return tx.immediate();
}

function cleanupStartupJobs(config, db, logger = console) {
    const rows = db
        .prepare(
            "SELECT id, status, cancel_requested FROM media WHERE status IN ('processing', 'queued') AND cancel_requested = 1"
        )
        .all();
    for (const row of rows) {
        cleanupJobDirs(config, row.id);
        try {
            db.prepare("DELETE FROM media WHERE id = ? AND status IN ('processing', 'queued')").run(row.id);
            logger.log(`[worker] Удалена отменённая задача #${row.id}`);
        } catch (err) {
            logger.error(`[worker] Не удалось удалить отменённую задачу #${row.id}: ${err.message}`);
        }
    }
}

async function runWorker(config, { logger = console, once = false } = {}) {
    fs.mkdirSync(config.workDir, { recursive: true });
    fs.mkdirSync(config.mediaDir, { recursive: true });
    const db = openDb(config.dbPath);
    cleanupStartupJobs(config, db, logger);
    const reset = db
        .prepare(
            "UPDATE media SET status = 'queued', progress = 0, error = NULL, updated_at = ? WHERE status = 'processing' AND cancel_requested = 0"
        )
        .run(Date.now());
    if (reset.changes > 0) logger.warn(`[worker] Возвращено в очередь прерванных задач: ${reset.changes}`);
    logger.log('[worker] Запущен');
    let stopping = false;
    const stop = () => {
        stopping = true;
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);

    while (!stopping) {
        let job = null;
        try {
            job = claimNext(db);
        } catch (err) {
            logger.error(`[worker] Ошибка очереди: ${err.message}`);
        }
        if (job) {
            logger.log(`[worker] Обработка #${job.id} (${job.source_type})`);
            const controller = new AbortController();
            const watcher = setInterval(() => {
                try {
                    if (isJobCancelled(db, job.id)) controller.abort();
                } catch {
                    // ignore
                }
            }, 500);
            if (watcher.unref) watcher.unref();
            let result = false;
            try {
                result = await processMediaJob(config, db, job, logger, controller.signal);
            } catch (err) {
                logger.error(`[worker] Непредвиденная ошибка #${job.id}: ${err.message}`);
                try {
                    db.prepare("UPDATE media SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(
                        redactMessage(err.message, config),
                        Date.now(),
                        job.id
                    );
                } catch {
                    // ignore
                }
            } finally {
                clearInterval(watcher);
            }
            if (once) break;
            if (result === 'cancelled') continue;
            continue;
        }
        if (once) break;
        await new Promise((resolve) => setTimeout(resolve, config.workerPollMs));
    }
    db.close();
}

if (require.main === module) {
    const config = loadConfig();
    runWorker(config).catch((err) => {
        console.error('[worker] Фатальная ошибка:', err);
        process.exit(1);
    });
}

module.exports = {
    UserError,
    CancelledError,
    killProcessTree,
    runProcess,
    probeMedia,
    transcodeVideo,
    downloadYoutube,
    makePosterFromImage,
    makePosterFromVideo,
    redactMessage,
    processMediaJob,
    claimNext,
    cleanupStartupJobs,
    isJobCancelled,
    runWorker
};
