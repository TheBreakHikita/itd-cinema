const fs = require('fs');
const path = require('path');
const { attachAd, parseAdQueue } = require('./ads');

const ALLOWED_EXTENSIONS = new Set([
    '.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.ts', '.mpg', '.mpeg', '.wmv', '.flv', '.ogv', '.3gp'
]);

function extractExtension(name) {
    const ext = path.extname(String(name || '')).toLowerCase();
    return ALLOWED_EXTENSIONS.has(ext) ? ext : '';
}

function safeOriginalName(name) {
    const base = path.basename(String(name || 'video')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return (base || 'video').slice(0, 200);
}

function titleFromFilename(name) {
    const base = path.basename(String(name || ''), path.extname(String(name || '')));
    return (base || 'Без названия').replace(/[_]+/g, ' ').trim().slice(0, 120) || 'Без названия';
}

const EMBED_SOURCE_TYPES = new Set(['alloha', 'iframe']);

function parseSourceMeta(row) {
    if (!row || !row.source_meta_json) return {};
    try {
        const parsed = JSON.parse(row.source_meta_json);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function isManualEmbedRow(row) {
    return Boolean(row && EMBED_SOURCE_TYPES.has(row.source_type));
}

function externalDescriptorFromRow(row) {
    if (!row || !EMBED_SOURCE_TYPES.has(row.source_type)) return null;
    const meta = parseSourceMeta(row);
    const playerUrl = String(meta.playerUrl || row.source_url || '').trim();
    if (!playerUrl) return null;
    return {
        provider: meta.provider || row.source_type,
        playerUrl,
        control: 'manual',
        synced: false,
        scheduleAllowed: false,
        autoEnd: false,
        canPause: false,
        canSeek: false,
        canVolume: false
    };
}

function moveFile(source, target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
        fs.renameSync(source, target);
    } catch (err) {
        if (err && (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'EEXIST')) {
            fs.copyFileSync(source, target);
            fs.unlinkSync(source);
        } else {
            throw err;
        }
    }
}

function freeDiskBytes(dir) {
    try {
        const stat = fs.statfsSync(dir);
        return Number(stat.bavail) * Number(stat.bsize);
    } catch {
        return Infinity;
    }
}

function diskUsage(dir) {
    try {
        const stat = fs.statfsSync(dir);
        const bsize = Number(stat.bsize);
        const totalBytes = Number(stat.blocks) * bsize;
        const freeBytes = Number(stat.bavail) * bsize;
        const usedBytes = Math.max(0, Number(stat.blocks - stat.bfree) * bsize);
        if (![totalBytes, freeBytes, usedBytes].every(Number.isFinite)) return null;
        return { totalBytes, freeBytes, usedBytes };
    } catch {
        return null;
    }
}

function relToData(config, absolutePath) {
    return path.relative(config.dataDir, absolutePath).split(path.sep).join('/');
}

function absFromData(config, relativePath) {
    const resolved = path.resolve(config.dataDir, relativePath);
    const root = path.resolve(config.dataDir) + path.sep;
    if (!resolved.startsWith(root)) throw new Error('Недопустимый путь к файлу');
    return resolved;
}

function createMediaService({ db, config, HttpError, removePosterFile = null }) {
    const minReserve = () => config.minFreeDiskMb * 1024 * 1024;
    const mediaBase = String(config.selfOrigin || '').replace(/\/+$/, '');

    function screeningPosterFiles(mediaId) {
        return db
            .prepare('SELECT custom_poster_file FROM screenings WHERE media_id = ? AND custom_poster_file IS NOT NULL')
            .all(Number(mediaId))
            .map((row) => row.custom_poster_file);
    }

    function cleanupPosterFiles(files) {
        if (typeof removePosterFile !== 'function') return;
        for (const file of files || []) {
            try {
                removePosterFile(file);
            } catch {
                // ignore cleanup errors
            }
        }
    }

    function assertDiskSpace(requiredBytes = 0) {
        const available = freeDiskBytes(config.dataDir);
        if (available < minReserve() + requiredBytes) {
            throw new HttpError(507, 'NO_DISK_SPACE', 'Недостаточно свободного места на сервере для обработки видео');
        }
    }

    function serialize(row) {
        if (!row) return null;
        const version = row.updated_at || 0;
        const ready = row.status === 'ready';
        const external = externalDescriptorFromRow(row);
        return {
            id: row.id,
            title: row.title,
            description: row.description,
            genre: row.genre,
            kind: row.kind || 'movie',
            sourceType: row.source_type,
            sourceUrl: row.source_url || null,
            originalName: row.original_name || null,
            status: row.status,
            progress: row.progress,
            error: row.error || null,
            cancelRequested: Boolean(row.cancel_requested),
            remotePriority: Boolean(row.remote_priority),
            durationSec: row.duration_sec,
            width: row.width,
            height: row.height,
            sizeBytes: row.size_bytes,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            encodeState: row.encode_state || null,
            encoderName: row.encoder_name || null,
            playbackUrl: ready ? `${mediaBase}/media/${row.id}/playback.mp4?v=${version}` : null,
            posterUrl: row.poster_file ? `${mediaBase}/media/${row.id}/poster.jpg?v=${version}` : null,
            ...(external ? { external } : {})
        };
    }

    function listByKind(kind) {
        return db
            .prepare(
                `SELECT m.*, j.state AS encode_state, e.name AS encoder_name
                 FROM media m
                 LEFT JOIN encode_jobs j ON j.media_id = m.id
                 LEFT JOIN encoders e ON e.id = j.owner_encoder_id
                 WHERE m.kind = ?
                 ORDER BY m.id DESC`
            )
            .all(kind)
            .map(serialize);
    }

    function listMedia() {
        return listByKind('movie');
    }

    function listIntros() {
        return db
            .prepare(
                `SELECT m.*, j.state AS encode_state, e.name AS encoder_name
                 FROM media m
                 LEFT JOIN encode_jobs j ON j.media_id = m.id
                 LEFT JOIN encoders e ON e.id = j.owner_encoder_id
                 WHERE m.kind = 'intro'
                   AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.media_id = m.id)
                 ORDER BY m.id DESC`
            )
            .all()
            .map(serialize);
    }

    function listAds() {
        return db
            .prepare(
                `SELECT m.*, j.state AS encode_state, e.name AS encoder_name,
                        a.id AS ad_id, a.emoji AS ad_emoji, a.nickname AS ad_nickname,
                        a.link_url AS ad_link_url, a.enabled AS ad_enabled, a.sort_order AS ad_sort_order
                 FROM ads a
                 JOIN media m ON m.id = a.media_id
                 LEFT JOIN encode_jobs j ON j.media_id = m.id
                 LEFT JOIN encoders e ON e.id = j.owner_encoder_id
                 ORDER BY a.sort_order ASC, a.id ASC`
            )
            .all()
            .map((row) => ({
                ...serialize(row),
                kind: 'ad',
                adId: row.ad_id,
                emoji: row.ad_emoji || '',
                nickname: row.ad_nickname || '',
                linkUrl: row.ad_link_url || '',
                enabled: Boolean(row.ad_enabled),
                sortOrder: row.ad_sort_order
            }));
    }

    function getMediaRow(id) {
        return db.prepare('SELECT * FROM media WHERE id = ?').get(Number(id)) || null;
    }

    function getMedia(id) {
        return serialize(getMediaRow(id));
    }

    function createUploaded({ filePath, originalName, extension, fields, sizeBytes, kind = 'movie' }) {
        const ext = extractExtension(`x${extension || path.extname(originalName || '')}`);
        if (!ext) {
            throw new HttpError(400, 'BAD_FILE_TYPE', 'Недопустимый формат видеофайла');
        }
        const requestedKind = kind === 'ad' ? 'ad' : kind === 'intro' ? 'intro' : 'movie';
        const mediaKind = requestedKind === 'ad' ? 'intro' : requestedKind;
        assertDiskSpace(sizeBytes);
        const safeName = safeOriginalName(originalName);
        const fallbackTitle =
            requestedKind === 'ad'
                ? 'Реклама'
                : requestedKind === 'intro'
                  ? 'Видео перед показом'
                  : titleFromFilename(safeName);
        const title = (fields.title && fields.title.trim()) || fallbackTitle;
        const now = Date.now();
        const info = db
            .prepare(
                `INSERT INTO media
                    (title, title_auto, description, genre, kind, source_type, source_url, original_name,
                     status, progress, size_bytes, remote_priority, created_at, updated_at)
                 VALUES (?, 0, ?, ?, ?, 'upload', NULL, ?, 'queued', 0, ?, ?, ?, ?)`
            )
            .run(
                title.slice(0, 120),
                (fields.description || '').trim(),
                requestedKind === 'movie' ? (fields.genre || '').trim() : '',
                mediaKind,
                safeName,
                sizeBytes,
                fields.remotePriority ? 1 : 0,
                now,
                now
            );
        const id = Number(info.lastInsertRowid);
        const workDir = path.join(config.workDir, String(id));
        const target = path.join(workDir, `source${ext}`);
        try {
            if (requestedKind === 'ad') {
                attachAd(
                    db,
                    id,
                    {
                        emoji: fields.emoji,
                        nickname: fields.nickname,
                        linkUrl: fields.linkUrl
                    },
                    now
                );
            }
            fs.mkdirSync(workDir, { recursive: true });
            moveFile(filePath, target);
            db.prepare('UPDATE media SET source_path = ?, updated_at = ? WHERE id = ?').run(
                relToData(config, target),
                now,
                id
            );
        } catch (err) {
            try {
                db.prepare('DELETE FROM media WHERE id = ?').run(id);
            } catch {
                // ignore cleanup errors
            }
            try {
                fs.rmSync(workDir, { recursive: true, force: true });
            } catch {
                // ignore
            }
            throw err;
        }
        const item = serialize(getMediaRow(id));
        return requestedKind === 'ad' ? { ...item, kind: 'ad' } : item;
    }

    const SOURCE_TITLES = {
        youtube: 'Видео с YouTube',
        vk: 'Видео из ВК',
        rutube: 'Видео с Rutube',
        alloha: 'Видео с Alloha',
        iframe: 'Встроенный плеер'
    };

    function createQueuedSource({ sourceType, url, meta = {}, title, genre, description }) {
        const now = Date.now();
        const hasTitle = Boolean(title && String(title).trim());
        const finalTitle = hasTitle ? String(title).trim().slice(0, 120) : SOURCE_TITLES[sourceType] || 'Видео';
        const info = db
            .prepare(
                `INSERT INTO media
                    (title, title_auto, description, genre, source_type, source_url, source_meta_json,
                     original_name, status, progress, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'queued', 0, ?, ?)`
            )
            .run(
                finalTitle,
                hasTitle ? 0 : 1,
                (description || '').trim(),
                (genre || '').trim(),
                sourceType,
                url,
                JSON.stringify(meta || {}),
                now,
                now
            );
        return serialize(getMediaRow(Number(info.lastInsertRowid)));
    }

    function createYoutube({ url, title, genre, description }) {
        return createQueuedSource({ sourceType: 'youtube', url, meta: { provider: 'youtube', inputUrl: url }, title, genre, description });
    }

    function createExternal({ sourceType, url, meta, title, genre, description }) {
        if (!['vk', 'rutube'].includes(sourceType)) {
            throw new HttpError(400, 'BAD_SOURCE_TYPE', 'Недопустимый внешний источник');
        }
        return createQueuedSource({ sourceType, url, meta, title, genre, description });
    }

    function createEmbed({ sourceType, url, meta = {}, title, genre, description }) {
        const embedType = sourceType === 'alloha' ? 'alloha' : 'iframe';
        const now = Date.now();
        const hasTitle = Boolean(title && String(title).trim());
        const finalTitle = hasTitle ? String(title).trim().slice(0, 120) : SOURCE_TITLES[embedType];
        const info = db
            .prepare(
                `INSERT INTO media
                    (title, title_auto, description, genre, source_type, source_url, source_meta_json,
                     original_name, status, progress, created_at, updated_at)
                 VALUES (?, 0, ?, ?, ?, ?, ?, NULL, 'ready', 100, ?, ?)`
            )
            .run(
                finalTitle,
                (description || '').trim(),
                (genre || '').trim(),
                embedType,
                url,
                JSON.stringify({ ...meta, provider: embedType, playerUrl: url, control: 'manual' }),
                now,
                now
            );
        return serialize(getMediaRow(Number(info.lastInsertRowid)));
    }

    function updateMedia(id, patch) {
        const row = getMediaRow(id);
        if (!row) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
        const fields = [];
        const values = [];
        for (const key of ['title', 'genre', 'description']) {
            if (patch[key] !== undefined) {
                fields.push(`${key} = ?`);
                values.push(patch[key]);
                if (key === 'title') fields.push('title_auto = 0');
            }
        }
        if (!fields.length) return serialize(row);
        fields.push('updated_at = ?');
        values.push(Date.now(), row.id);
        db.prepare(`UPDATE media SET ${fields.join(', ')} WHERE id = ?`).run(...values);
        return serialize(getMediaRow(row.id));
    }

    function retryMedia(id) {
        const row = getMediaRow(id);
        if (!row) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
        if (row.status !== 'failed') {
            throw new HttpError(409, 'MEDIA_NOT_FAILED', 'Повторить можно только обработку фильма с ошибкой');
        }
        if (row.source_type === 'upload') {
            let exists = false;
            if (row.source_path) {
                try {
                    exists = fs.existsSync(absFromData(config, row.source_path));
                } catch {
                    exists = false;
                }
            }
            if (!exists) {
                throw new HttpError(
                    409,
                    'SOURCE_MISSING',
                    'Исходный файл загрузки удалён. Загрузите файл заново.'
                );
            }
        }
        db.prepare(
            "UPDATE media SET status = 'queued', progress = 0, error = NULL, cancel_requested = 0, updated_at = ? WHERE id = ?"
        ).run(Date.now(), row.id);
        return serialize(getMediaRow(row.id));
    }

    function cleanupMediaDirs(id) {
        for (const dir of [path.join(config.mediaDir, String(id)), path.join(config.workDir, String(id))]) {
            try {
                fs.rmSync(dir, { recursive: true, force: true });
            } catch {
                // ignore
            }
        }
    }

    function cancelMedia(id) {
        let posterFiles = [];
        const tx = db.transaction(() => {
            const row = getMediaRow(id);
            if (!row) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
            if (row.status === 'queued') {
                posterFiles = screeningPosterFiles(row.id);
                db.prepare('DELETE FROM screenings WHERE media_id = ?').run(row.id);
                db.prepare('DELETE FROM media WHERE id = ?').run(row.id);
                return { removed: true, cancelling: false, id: row.id };
            }
            if (row.status === 'processing') {
                db.prepare('UPDATE media SET cancel_requested = 1, updated_at = ? WHERE id = ?').run(Date.now(), row.id);
                return { removed: false, cancelling: true, id: row.id };
            }
            throw new HttpError(409, 'MEDIA_NOT_CANCELLABLE', 'Эту загрузку уже нельзя отменить');
        });
        const result = tx.immediate();
        if (result.removed) {
            cleanupMediaDirs(result.id);
            cleanupPosterFiles(posterFiles);
        }
        return { removed: result.removed, cancelling: result.cancelling };
    }

    function deleteMedia(id) {
        const row = getMediaRow(id);
        if (!row) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
        const playbackRow = db.prepare('SELECT * FROM playback WHERE id = 1').get() || null;
        const inAdQueue = playbackRow ? parseAdQueue(playbackRow.ad_queue_json).includes(row.id) : false;
        const active =
            playbackRow &&
            (playbackRow.media_id === row.id ||
                playbackRow.intro_media_id === row.id ||
                playbackRow.ad_media_id === row.id ||
                inAdQueue);
        if (active) throw new HttpError(409, 'MEDIA_ACTIVE', 'Нельзя удалить фильм, который сейчас в показе');
        if (row.status === 'processing' || row.status === 'queued') {
            throw new HttpError(409, 'MEDIA_BUSY', 'Дождитесь завершения обработки фильма перед удалением');
        }
        let posterFiles = [];
        const tx = db.transaction(() => {
            posterFiles = screeningPosterFiles(row.id);
            db.prepare('DELETE FROM screenings WHERE media_id = ?').run(row.id);
            db.prepare('DELETE FROM media WHERE id = ?').run(row.id);
        });
        tx();
        cleanupMediaDirs(row.id);
        cleanupPosterFiles(posterFiles);
        return true;
    }

    function getPlaybackMedia(mediaId) {
        const row = getMediaRow(mediaId);
        if (!row) return null;
        const external = externalDescriptorFromRow(row);
        return {
            id: row.id,
            title: row.title,
            description: row.description,
            genre: row.genre,
            durationSec: row.duration_sec,
            posterUrl: row.poster_file ? `${mediaBase}/media/${row.id}/poster.jpg?v=${row.updated_at}` : null,
            streamUrl: external ? null : `${mediaBase}/media/${row.id}/playback.mp4?v=${row.updated_at}`,
            ...(external ? { external } : {})
        };
    }

    return {
        serialize,
        listMedia,
        listIntros,
        listAds,
        getMediaRow,
        getMedia,
        createUploaded,
        createYoutube,
        createExternal,
        createEmbed,
        updateMedia,
        retryMedia,
        cancelMedia,
        cleanupMediaDirs,
        deleteMedia,
        getPlaybackMedia,
        assertDiskSpace,
        freeDiskBytes,
        diskUsage
    };
}

module.exports = {
    ALLOWED_EXTENSIONS,
    extractExtension,
    safeOriginalName,
    titleFromFilename,
    moveFile,
    freeDiskBytes,
    diskUsage,
    relToData,
    absFromData,
    EMBED_SOURCE_TYPES,
    isManualEmbedRow,
    externalDescriptorFromRow,
    parseSourceMeta,
    createMediaService
};
