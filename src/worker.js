#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const { openDb } = require('./db');
const { freeDiskBytes, moveFile, absFromData, relToData } = require('./media');
const { createEncodersService } = require('./encoders');
const {
    UserError,
    CancelledError,
    killProcessTree,
    clamp,
    runProcess,
    probeMedia,
    transcodeVideo,
    encodingProfileFromConfig
} = require('../shared/transcode');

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

const SOURCE_NAMES = { youtube: 'YouTube', vk: 'ВК', rutube: 'Rutube' };

function sourceName(sourceType) {
    return SOURCE_NAMES[sourceType] || 'источника';
}

function mapYoutubeError(err, config, sourceType = 'youtube') {
    let text = String(err?.message || err || '');
    if (config.ytdlpProxy) text = text.split(config.ytdlpProxy).join('***');
    if (config.ytdlpCookiesFile) text = text.split(config.ytdlpCookiesFile).join('***');
    const lower = text.toLowerCase();
    const name = sourceName(sourceType);
    if (sourceType === 'youtube' && (lower.includes('sign in to confirm') || lower.includes("you're not a bot") || lower.includes('cookies'))) {
        return new UserError('YouTube требует подтверждения (проверка «не бот»). Настройте YTDLP_COOKIES_FILE или прокси.');
    }
    if (lower.includes('private video') || lower.includes('video is private')) {
        return new UserError(`Видео ${name} приватное и недоступно для загрузки.`);
    }
    if (lower.includes('video unavailable') || lower.includes('video is unavailable')) {
        return new UserError(`Видео недоступно на ${name} (удалено или ограничено).`);
    }
    if (lower.includes('age') && lower.includes('confirm')) {
        return new UserError('Видео имеет возрастное ограничение. Нужны cookies для yt-dlp.');
    }
    if (lower.includes('drm') || lower.includes('protected')) {
        return new UserError(`Видео ${name} защищено DRM или платным доступом и не может быть загружено.`);
    }
    if (lower.includes('live') || lower.includes('is streaming')) {
        return new UserError(`Прямые эфиры ${name} не поддерживаются. Используйте обычную запись.`);
    }
    const tail = text.replace(/\s+/g, ' ').trim().slice(0, 600);
    return new Error(`Ошибка yt-dlp (${name}): ${tail}`);
}

async function downloadYoutube(config, url, workDir, { onProgress, onMeta, signal = null, sourceType = 'youtube' }) {
    const name = sourceName(sourceType);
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
        throw mapYoutubeError(err, config, sourceType);
    }

    if (!info || typeof info !== 'object') throw new UserError(`Не удалось получить данные видео ${name}`);
    if (info.has_drm) throw new UserError(`Видео ${name} защищено DRM и не может быть загружено.`);
    if (info.is_live === true || ['is_live', 'is_upcoming', 'post_live'].includes(info.live_status)) {
        throw new UserError(`Прямые эфиры и премьеры ${name} не поддерживаются. Используйте обычную запись.`);
    }
    const durationSec = Number(info.duration);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
        throw new UserError(`Не удалось определить длительность видео ${name}. Прямые эфиры не поддерживаются.`);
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
        throw mapYoutubeError(err, config, sourceType);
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

function cleanupAfterFailure(config, row) {
    const id = row.id;
    const workDir = path.join(config.workDir, String(id));
    if (row.source_type === 'upload') {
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
}

function markMediaFailed(config, db, row, rawMessage, logger) {
    const message = redactMessage(rawMessage, config);
    try {
        db.prepare("UPDATE media SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(
            message,
            Date.now(),
            row.id
        );
    } catch (dbErr) {
        logger.error(`[worker] Не удалось сохранить ошибку #${row.id}: ${dbErr.message}`);
    }
    cleanupAfterFailure(config, row);
    logger.error(`[worker] Ошибка #${row.id}: ${message}`);
    return message;
}

function cleanupCancelledJob(config, db, id, logger, { processingOnly = true } = {}) {
    cleanupJobDirs(config, id);
    try {
        if (processingOnly) {
            db.prepare("DELETE FROM media WHERE id = ? AND status = 'processing'").run(id);
        } else {
            db.prepare('DELETE FROM media WHERE id = ?').run(id);
        }
    } catch (dbErr) {
        logger.error(`[worker] Не удалось удалить отменённую задачу #${id}: ${dbErr.message}`);
    }
    logger.log(`[worker] Загрузка #${id} отменена`);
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
            if (!row.source_url) throw new UserError('Не указана ссылка на источник видео');
            setProgress(1);
            const downloaded = await downloadYoutube(config, row.source_url, workDir, {
                sourceType: row.source_type,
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
            cleanupCancelledJob(config, db, id, logger);
            return 'cancelled';
        }
        markMediaFailed(config, db, row, err?.userMessage || err?.message || String(err), logger);
        return false;
    }
}

function claimNext(db) {
    const tx = db.transaction(() => {
        const row = db
            .prepare(
                "SELECT * FROM media WHERE status = 'queued' AND cancel_requested = 0 AND source_type IN ('upload', 'youtube', 'vk', 'rutube') ORDER BY id ASC LIMIT 1"
            )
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

function reconcileStartupJobs(config, db, encodersService, logger = console) {
    cleanupStartupJobs(config, db, logger);
    const now = Date.now();
    encodersService.expireLeases(now);
    db.prepare(
        `UPDATE encode_jobs
         SET state = 'ready', owner_encoder_id = NULL, lease_token_hash = NULL, lease_expires_at = NULL,
             progress = 0, updated_at = ?
         WHERE state = 'leased' AND owner_encoder_id IS NULL`
    ).run(now);
    const reset = db
        .prepare(
            `UPDATE media
             SET status = 'queued', progress = 0, error = NULL, updated_at = ?
             WHERE status = 'processing' AND cancel_requested = 0
               AND id NOT IN (SELECT media_id FROM encode_jobs)`
        )
        .run(now);
    if (reset.changes > 0) logger.warn(`[worker] Возвращено в очередь прерванных задач: ${reset.changes}`);
}

async function prepareMediaJob(config, db, row, encodersService, logger = console, signal = null) {
    const id = row.id;
    const workDir = path.join(config.workDir, String(id));
    let lastProgress = -1;
    const throwIfCancelled = () => {
        if ((signal && signal.aborted) || isJobCancelled(db, id)) throw new CancelledError();
    };
    const setProgress = (value) => {
        const p = clamp(Math.round(value), 0, 50);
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
        let infoDuration = Number(row.duration_sec) || 0;
        if (isUpload) {
            if (!row.source_path) throw new UserError('Исходный файл загрузки не найден');
            source = absFromData(config, row.source_path);
            if (!fs.existsSync(source)) throw new UserError('Исходный файл загрузки не найден. Загрузите файл заново.');
            fs.mkdirSync(workDir, { recursive: true });
        } else {
            if (!row.source_url) throw new UserError('Не указана ссылка на источник видео');
            setProgress(1);
            const downloaded = await downloadYoutube(config, row.source_url, workDir, {
                sourceType: row.source_type,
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
        const sha256 = await encodersService.sha256File(source);
        throwIfCancelled();
        encodersService.createJob(
            {
                mediaId: id,
                sourcePath: relToData(config, source),
                sourceSize: sourceStat.size,
                sourceSha256: sha256
            },
            Date.now()
        );
        logger.log(`[worker] Подготовлено задание #${id} (${isUpload ? 'upload' : row.source_type})`);
        return 'prepared';
    } catch (err) {
        const cancelled = Boolean((err && err.isCancelled) || (signal && signal.aborted) || isJobCancelled(db, id));
        if (cancelled) {
            cleanupCancelledJob(config, db, id, logger);
            return 'cancelled';
        }
        markMediaFailed(config, db, row, err?.userMessage || err?.message || String(err), logger);
        return 'failed';
    }
}

async function encodeLocalJob(config, db, encodersService, job, logger = console, signal = null) {
    const id = job.media_id;
    const workDir = path.join(config.workDir, String(id));
    const outDir = path.join(config.mediaDir, String(id));
    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(id);
    if (!media) throw new CancelledError();
    const source = job.source_path ? absFromData(config, job.source_path) : null;
    if (!source || !fs.existsSync(source)) throw new UserError('Исходный файл задания не найден');
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    const output = path.join(workDir, 'playback.mp4');
    let lastProgress = -1;
    logger.log(`[worker] Локальное кодирование #${id}`);
    await transcodeVideo(config, {
        source,
        output,
        durationSec: Number(media.duration_sec) || Number(job.media_duration) || 0,
        signal,
        onProgress: (p) => {
            const value = clamp(Math.round(p), 0, 100);
            if (value === lastProgress) return;
            lastProgress = value;
            encodersService.updateJobProgress(job.id, value, { encoderId: null });
        }
    });
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
        throw new Error('ffmpeg не создал итоговый файл');
    }
    const size = fs.statSync(output).size;
    const hash = await encodersService.sha256File(output);
    encodersService.markLocalUploaded(job.id, { outputSize: size, outputSha256: hash });
    logger.log(`[worker] Локальное кодирование #${id} завершено`);
    return 'uploaded';
}

function validateEncodedOutput(config, sourceProbe, finalProbe, mediaRow, sizeBytes) {
    const problems = [];
    if (finalProbe.videoCodec && finalProbe.videoCodec !== 'h264') {
        problems.push(`видеокодек ${finalProbe.videoCodec}`);
    }
    if (finalProbe.pixFmt && finalProbe.pixFmt !== 'yuv420p') {
        problems.push(`формат пикселей ${finalProbe.pixFmt}`);
    }
    if (sourceProbe.hasAudio && finalProbe.audioCodec !== 'aac') {
        problems.push(`аудиокодек ${finalProbe.audioCodec || 'отсутствует'}`);
    }
    if (finalProbe.height && finalProbe.height > config.maxHeight + 2) {
        problems.push(`высота ${finalProbe.height} > ${config.maxHeight}`);
    }
    const expected = Number(mediaRow.duration_sec || sourceProbe.durationSec || 0);
    if (expected > 0 && Math.abs(finalProbe.durationSec - expected) > Math.max(2, expected * 0.02)) {
        problems.push(`длительность ${finalProbe.durationSec.toFixed(2)} с вместо ${expected.toFixed(2)} с`);
    }
    if (problems.length) {
        throw new Error(`Результат кодирования не прошёл проверку: ${problems.join(', ')}`);
    }
}

async function finalizeJob(config, db, encodersService, job, logger = console, signal = null) {
    const id = job.media_id;
    const workDir = path.join(config.workDir, String(id));
    const outDir = path.join(config.mediaDir, String(id));
    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(id);
    if (!media) throw new CancelledError();
    const throwIfCancelled = () => {
        if ((signal && signal.aborted) || isJobCancelled(db, id)) throw new CancelledError();
    };
    throwIfCancelled();
    const output = path.join(workDir, 'playback.mp4');
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
        throw new Error('Файл результата кодирования не найден');
    }
    const sizeBytes = fs.statSync(output).size;
    const source = job.source_path ? absFromData(config, job.source_path) : null;
    if (!source || !fs.existsSync(source)) throw new Error('Исходный файл для проверки результата не найден');
    const sourceProbe = await probeMedia(config, source, signal);
    const finalProbe = await probeMedia(config, output, signal);
    validateEncodedOutput(config, sourceProbe, finalProbe, media, sizeBytes);
    throwIfCancelled();

    const tempPoster = path.join(workDir, 'poster.jpg');
    let hasPoster = false;
    try {
        const files = fs.readdirSync(workDir);
        const image = files.find((name) => /^source\.(jpe?g|png|webp)$/i.test(name));
        if (image) hasPoster = await makePosterFromImage(config, path.join(workDir, image), tempPoster, signal);
    } catch {
        hasPoster = false;
    }
    if (!hasPoster) hasPoster = await makePosterFromVideo(config, output, tempPoster, finalProbe.durationSec, signal);
    throwIfCancelled();

    fs.mkdirSync(outDir, { recursive: true });
    const finalPlayback = path.join(outDir, 'playback.mp4');
    moveFile(output, finalPlayback);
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
    const isUpload = media.source_type === 'upload';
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
            isUpload ? null : media.source_url,
            Date.now(),
            id
        );
    if (finalInfo.changes === 0) throw new CancelledError();
    encodersService.deleteJob(job.id);
    fs.rmSync(workDir, { recursive: true, force: true });
    logger.log(`[worker] Готово: #${id} "${media.title}"`);
    return 'done';
}

async function finalizeNextUploaded(config, db, encodersService, logger) {
    const job = encodersService.nextUploadedJob(Date.now());
    if (!job) return false;
    const mediaRow = db.prepare('SELECT * FROM media WHERE id = ?').get(job.media_id);
    if (!mediaRow) {
        encodersService.deleteJob(job.id);
        return true;
    }
    logger.log(`[worker] Финализация #${job.media_id}`);
    try {
        await finalizeJob(config, db, encodersService, job, logger);
    } catch (err) {
        const cancelled = Boolean(err && err.isCancelled) || isJobCancelled(db, job.media_id);
        if (cancelled) {
            cleanupCancelledJob(config, db, job.media_id, logger);
            return true;
        }
        const message = redactMessage(err?.userMessage || err?.message || String(err), config);
        try {
            fs.rmSync(path.join(config.workDir, String(job.media_id), 'playback.mp4'), { force: true });
        } catch {
            // ignore
        }
        encodersService.cleanupRemoteOutput(job.media_id);
        if (job.owner_encoder_id) {
            encodersService.requeueJob(job, { failed: true, error: message }, Date.now());
            logger.error(`[worker] Ошибка результата с ПК #${job.media_id}: ${message}; задание возвращено в очередь`);
        } else {
            encodersService.deleteJob(job.id);
            markMediaFailed(config, db, mediaRow, message, logger);
        }
    }
    return true;
}

function cleanupCancelledProcessing(config, db, encodersService, logger) {
    const rows = db
        .prepare("SELECT id FROM media WHERE status = 'processing' AND cancel_requested = 1")
        .all();
    for (const row of rows) {
        encodersService.cleanupRemoteOutput(row.id);
        cleanupCancelledJob(config, db, row.id, logger);
    }
    return rows.length;
}

function encodeFailure(config, db, encodersService, job, mediaRow, err, logger) {
    const cancelled = Boolean(err && err.isCancelled) || isJobCancelled(db, mediaRow.id);
    if (cancelled) {
        cleanupCancelledJob(config, db, mediaRow.id, logger);
        return 'cancelled';
    }
    encodersService.deleteJob(job.id);
    markMediaFailed(config, db, mediaRow, err?.userMessage || err?.message || String(err), logger);
    return 'failed';
}

async function runWorker(config, { logger = console, once = false } = {}) {
    fs.mkdirSync(config.workDir, { recursive: true });
    fs.mkdirSync(config.mediaDir, { recursive: true });
    const db = openDb(config.dbPath, { mediaDir: config.mediaDir });
    const encodersService = createEncodersService({ db, config, logger });
    reconcileStartupJobs(config, db, encodersService, logger);
    logger.log('[worker] Запущен');

    let stopping = false;
    const stop = () => {
        stopping = true;
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    async function coordinatorLoop() {
        while (!stopping) {
            let didWork = false;
            try {
                if (cleanupCancelledProcessing(config, db, encodersService, logger) > 0) didWork = true;
                if (encodersService.expireLeases(Date.now()) > 0) didWork = true;
                if (await finalizeNextUploaded(config, db, encodersService, logger)) didWork = true;
                if (!stopping) {
                    const job = claimNext(db);
                    if (job) {
                        const controller = new AbortController();
                        const watcher = setInterval(() => {
                            try {
                                if (isJobCancelled(db, job.id)) controller.abort();
                            } catch {
                                // ignore
                            }
                        }, 500);
                        if (watcher.unref) watcher.unref();
                        try {
                            logger.log(`[worker] Подготовка #${job.id} (${job.source_type})`);
                            const result = await prepareMediaJob(config, db, job, encodersService, logger, controller.signal);
                            if (result === 'prepared' || result === 'cancelled') didWork = true;
                        } finally {
                            clearInterval(watcher);
                        }
                    }
                }
            } catch (err) {
                logger.error(`[worker] Ошибка координатора: ${err.message}`);
            }
            if (once) break;
            if (!didWork) await sleep(config.workerPollMs);
        }
    }

    async function localEncoderLoop() {
        while (!stopping) {
            let didWork = false;
            try {
                const job = encodersService.claimLocalJob(Date.now());
                if (job) {
                    didWork = true;
                    const mediaRow = db.prepare('SELECT * FROM media WHERE id = ?').get(job.media_id);
                    if (!mediaRow) {
                        encodersService.deleteJob(job.id);
                        continue;
                    }
                    const controller = new AbortController();
                    const watcher = setInterval(() => {
                        try {
                            if (isJobCancelled(db, job.media_id)) controller.abort();
                        } catch {
                            // ignore
                        }
                    }, 500);
                    if (watcher.unref) watcher.unref();
                    try {
                        await encodeLocalJob(config, db, encodersService, job, logger, controller.signal);
                    } catch (err) {
                        encodeFailure(config, db, encodersService, job, mediaRow, err, logger);
                    } finally {
                        clearInterval(watcher);
                    }
                }
            } catch (err) {
                logger.error(`[worker] Ошибка локального кодировщика: ${err.message}`);
            }
            if (once) {
                if (!didWork) break;
                continue;
            }
            if (!didWork) await sleep(config.workerPollMs);
        }
    }

    await Promise.all([coordinatorLoop(), localEncoderLoop()]);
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
    encodingProfileFromConfig,
    downloadYoutube,
    makePosterFromImage,
    makePosterFromVideo,
    redactMessage,
    processMediaJob,
    prepareMediaJob,
    encodeLocalJob,
    finalizeJob,
    finalizeNextUploaded,
    validateEncodedOutput,
    claimNext,
    cleanupStartupJobs,
    reconcileStartupJobs,
    isJobCancelled,
    runWorker
};
