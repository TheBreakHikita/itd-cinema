const { HttpError } = require('./errors');
const { getSettings } = require('./settings');
const { localInputToUtcMs } = require('./util/time');

function mapScreening(row, mediaBase = '') {
    if (!row) return null;
    const base = String(mediaBase || '').replace(/\/+$/, '');
    const customPosterUrl = row.custom_poster_file
        ? `${base}/media/${row.custom_poster_file}?v=${row.updated_at}`
        : null;
    const mediaPosterUrl = row.poster_file
        ? `${base}/media/${row.media_id}/poster.jpg?v=${row.media_updated_at}`
        : null;
    return {
        id: row.id,
        mediaId: row.media_id,
        startsAt: row.starts_at,
        autoStart: Boolean(row.auto_start),
        titleOverride: row.title_override || null,
        genreOverride: row.genre_override || null,
        status: row.status,
        hiddenFromPublic: Boolean(row.hidden_from_public),
        title: row.title_override || row.media_title,
        genre: row.genre_override || row.media_genre || '',
        mediaTitle: row.media_title,
        mediaStatus: row.media_status,
        posterUrl: customPosterUrl || mediaPosterUrl,
        customPosterUrl,
        hasCustomPoster: Boolean(row.custom_poster_file),
        durationSec: row.media_duration_sec,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

const SELECT_BASE = `
    SELECT s.*, m.title AS media_title, m.genre AS media_genre, m.status AS media_status,
           m.poster_file AS poster_file, m.duration_sec AS media_duration_sec, m.updated_at AS media_updated_at
    FROM screenings s JOIN media m ON m.id = s.media_id
`;

function createScreeningsService(db, { mediaBase = '', removePosterFile = null } = {}) {
    const map = (row) => mapScreening(row, mediaBase);

    function cleanupPoster(file) {
        if (!file || typeof removePosterFile !== 'function') return;
        try {
            removePosterFile(file);
        } catch {
            // ignore cleanup errors
        }
    }

    function getRow(id) {
        return db.prepare(`${SELECT_BASE} WHERE s.id = ?`).get(Number(id)) || null;
    }

    function getScreening(id) {
        return map(getRow(id));
    }

    function listAll() {
        return db.prepare(`${SELECT_BASE} ORDER BY s.starts_at ASC, s.id ASC`).all().map(map);
    }

    function listPublic(now = Date.now()) {
        const since = now - 24 * 60 * 60 * 1000;
        return db
            .prepare(
                `${SELECT_BASE}
                 WHERE m.status = 'ready'
                   AND s.hidden_from_public = 0
                   AND s.status IN ('scheduled', 'playing', 'completed')
                   AND (s.status IN ('scheduled', 'playing') OR s.starts_at >= ?)
                 ORDER BY s.starts_at ASC, s.id ASC`
            )
            .all(since)
            .map(map);
    }

    function resolveStartsAt(local, timezone) {
        const ms = localInputToUtcMs(local, timezone);
        if (ms === null) throw new HttpError(400, 'BAD_DATETIME', 'Некорректные дата или время сеанса');
        return ms;
    }

    function assertReadyMedia(mediaId) {
        const media = db.prepare('SELECT id, status, duration_sec FROM media WHERE id = ?').get(Number(mediaId));
        if (!media) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
        if (media.status !== 'ready' || !(Number(media.duration_sec) > 0)) {
            throw new HttpError(409, 'MEDIA_NOT_READY', 'В расписание можно добавить только готовый фильм');
        }
        return media;
    }

    function create(data) {
        const settings = getSettings(db);
        const startsAt = resolveStartsAt(data.startsAtLocal, settings.timezone);
        assertReadyMedia(data.mediaId);
        const now = Date.now();
        const info = db
            .prepare(
                `INSERT INTO screenings
                    (media_id, starts_at, auto_start, title_override, genre_override, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?)`
            )
            .run(
                data.mediaId,
                startsAt,
                data.autoStart === false ? 0 : 1,
                data.titleOverride || null,
                data.genreOverride || null,
                now,
                now
            );
        return getScreening(Number(info.lastInsertRowid));
    }

    function update(id, patch) {
        const row = getRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        if (['playing', 'completed'].includes(row.status)) {
            throw new HttpError(409, 'SCREENING_LOCKED', 'Нельзя изменить идущий или завершённый сеанс');
        }
        const settings = getSettings(db);
        const fields = [];
        const values = [];
        let reschedule = false;

        if (patch.mediaId !== undefined) {
            assertReadyMedia(patch.mediaId);
            fields.push('media_id = ?');
            values.push(patch.mediaId);
        }
        if (patch.startsAtLocal !== undefined) {
            fields.push('starts_at = ?');
            values.push(resolveStartsAt(patch.startsAtLocal, settings.timezone));
            reschedule = true;
        }
        if (patch.autoStart !== undefined) {
            fields.push('auto_start = ?');
            values.push(patch.autoStart ? 1 : 0);
        }
        if (patch.titleOverride !== undefined) {
            fields.push('title_override = ?');
            values.push(patch.titleOverride || null);
        }
        if (patch.genreOverride !== undefined) {
            fields.push('genre_override = ?');
            values.push(patch.genreOverride || null);
        }
        if (patch.status !== undefined) {
            fields.push('status = ?');
            values.push(patch.status);
        } else if (reschedule && ['missed', 'cancelled'].includes(row.status)) {
            fields.push("status = 'scheduled'");
        }

        if (!fields.length) return map(row);
        fields.push('updated_at = ?');
        values.push(Date.now(), row.id);
        db.prepare(`UPDATE screenings SET ${fields.join(', ')} WHERE id = ?`).run(...values);
        return getScreening(row.id);
    }

    function remove(id) {
        const row = getRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        if (row.status === 'playing') {
            throw new HttpError(409, 'SCREENING_PLAYING', 'Нельзя удалить идущий сеанс — сначала завершите показ');
        }
        db.prepare('DELETE FROM screenings WHERE id = ?').run(row.id);
        cleanupPoster(row.custom_poster_file);
        return true;
    }

    function setHiddenFromPublic(id, hidden, now = Date.now()) {
        const row = getRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        if (row.status !== 'completed') {
            throw new HttpError(
                409,
                'SCREENING_NOT_COMPLETED',
                'Скрыть из афиши можно только завершённый сеанс'
            );
        }
        const removedPoster = hidden ? row.custom_poster_file : null;
        if (hidden) {
            db.prepare(
                'UPDATE screenings SET hidden_from_public = 1, custom_poster_file = NULL, updated_at = ? WHERE id = ?'
            ).run(now, row.id);
        } else {
            db.prepare('UPDATE screenings SET hidden_from_public = 0, updated_at = ? WHERE id = ?').run(now, row.id);
        }
        cleanupPoster(removedPoster);
        return getScreening(row.id);
    }

    return { getScreening, listAll, listPublic, create, update, remove, setHiddenFromPublic };
}

module.exports = { createScreeningsService, mapScreening };
