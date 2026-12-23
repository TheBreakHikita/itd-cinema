const { HttpError } = require('./errors');
const { getSettings } = require('./settings');
const { localInputToUtcMs } = require('./util/time');

function isPendingQueuedRow(row) {
    return Boolean(
        row &&
            row.status === 'scheduled' &&
            (row.queue_after_id !== null || row.queue_position !== null)
    );
}

function mapScreening(row, mediaBase = '') {
    if (!row) return null;
    const base = String(mediaBase || '').replace(/\/+$/, '');
    const queued = isPendingQueuedRow(row);
    const customPosterUrl = row.custom_poster_file
        ? `${base}/media/${row.custom_poster_file}?v=${row.updated_at}`
        : null;
    const mediaPosterUrl = row.poster_file
        ? `${base}/media/${row.media_id}/poster.jpg?v=${row.media_updated_at}`
        : null;
    return {
        id: row.id,
        mediaId: row.media_id,
        startsAt: queued ? null : row.starts_at,
        autoStart: Boolean(row.auto_start),
        titleOverride: row.title_override || null,
        genreOverride: row.genre_override || null,
        status: row.status,
        hiddenFromPublic: Boolean(row.hidden_from_public),
        isQueued: queued,
        queueAfterId: row.queue_after_id || null,
        queueAfterTitle: row.queue_after_title || null,
        queuePosition: row.queue_position || null,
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
           m.poster_file AS poster_file, m.duration_sec AS media_duration_sec, m.updated_at AS media_updated_at,
           COALESCE(a.title_override, am.title) AS queue_after_title
    FROM screenings s
    JOIN media m ON m.id = s.media_id
    LEFT JOIN screenings a ON a.id = s.queue_after_id
    LEFT JOIN media am ON am.id = a.media_id
`;

const QUEUE_ORDER = `
    ORDER BY CASE WHEN s.queue_position IS NOT NULL THEN 0 ELSE 1 END,
             s.queue_position ASC, s.id ASC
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
        return db
            .prepare(
                `${SELECT_BASE}
                 WHERE NOT (s.status = 'scheduled' AND (s.queue_after_id IS NOT NULL OR s.queue_position IS NOT NULL))
                 ORDER BY s.starts_at ASC, s.id ASC`
            )
            .all()
            .map(map);
    }

    function listQueue() {
        return db
            .prepare(
                `${SELECT_BASE}
                 WHERE s.status = 'scheduled' AND (s.queue_after_id IS NOT NULL OR s.queue_position IS NOT NULL)
                 ${QUEUE_ORDER}`
            )
            .all()
            .map(map);
    }

    function listPublic(now = Date.now()) {
        const since = now - 24 * 60 * 60 * 1000;
        return db
            .prepare(
                `${SELECT_BASE}
                 WHERE m.status = 'ready'
                   AND s.hidden_from_public = 0
                   AND s.queue_after_id IS NULL
                   AND s.queue_position IS NULL
                   AND s.status IN ('scheduled', 'playing', 'completed')
                   AND (s.status IN ('scheduled', 'playing') OR s.starts_at >= ?)
                 ORDER BY s.starts_at ASC, s.id ASC`
            )
            .all(since)
            .map(map);
    }

    function listPublicQueue() {
        return db
            .prepare(
                `${SELECT_BASE}
                 WHERE m.status = 'ready'
                   AND s.status = 'scheduled'
                   AND (s.queue_after_id IS NOT NULL OR s.queue_position IS NOT NULL)
                 ${QUEUE_ORDER}`
            )
            .all()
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

    function renumberGeneralQueue() {
        const rows = db
            .prepare(
                `SELECT id FROM screenings
                 WHERE status = 'scheduled' AND queue_position IS NOT NULL AND queue_after_id IS NULL
                 ORDER BY queue_position ASC, id ASC`
            )
            .all();
        const update = db.prepare('UPDATE screenings SET queue_position = ? WHERE id = ?');
        rows.forEach((row, index) => {
            update.run(index + 1, row.id);
        });
    }

    function enqueue({ mediaId, afterScreeningId = null }) {
        assertReadyMedia(mediaId);
        const now = Date.now();
        const afterId = afterScreeningId === null || afterScreeningId === undefined ? null : Number(afterScreeningId);

        const tx = db.transaction(() => {
            if (afterId !== null) {
                const anchor = db.prepare('SELECT * FROM screenings WHERE id = ?').get(afterId);
                if (!anchor) {
                    throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс, после которого нужно поставить фильм, не найден');
                }
                if (!['scheduled', 'playing'].includes(anchor.status)) {
                    throw new HttpError(
                        409,
                        'SCREENING_NOT_ANCHORABLE',
                        'Можно добавить фильм только после запланированного или идущего сеанса'
                    );
                }
                const existingChild = db
                    .prepare(
                        `SELECT id FROM screenings
                         WHERE queue_after_id = ? AND status = 'scheduled'
                         ORDER BY id ASC LIMIT 1`
                    )
                    .get(anchor.id);
                const info = db
                    .prepare(
                        `INSERT INTO screenings
                            (media_id, starts_at, auto_start, status, queue_after_id, queue_position, created_at, updated_at)
                         VALUES (?, 0, 1, 'scheduled', NULL, NULL, ?, ?)`
                    )
                    .run(mediaId, now, now);
                const newId = Number(info.lastInsertRowid);
                if (existingChild) {
                    db.prepare('UPDATE screenings SET queue_after_id = ?, updated_at = ? WHERE id = ?').run(
                        newId,
                        now,
                        existingChild.id
                    );
                }
                db.prepare('UPDATE screenings SET queue_after_id = ?, updated_at = ? WHERE id = ?').run(
                    anchor.id,
                    now,
                    newId
                );
                return newId;
            }

            const maxRow = db
                .prepare(
                    `SELECT COALESCE(MAX(queue_position), 0) AS max_pos
                     FROM screenings
                     WHERE status = 'scheduled' AND queue_position IS NOT NULL AND queue_after_id IS NULL`
                )
                .get();
            const position = Number(maxRow.max_pos) + 1;
            const info = db
                .prepare(
                    `INSERT INTO screenings
                        (media_id, starts_at, auto_start, status, queue_after_id, queue_position, created_at, updated_at)
                     VALUES (?, 0, 1, 'scheduled', NULL, ?, ?, ?)`
                )
                .run(mediaId, position, now, now);
            return Number(info.lastInsertRowid);
        });

        const newId = tx();
        return getScreening(newId);
    }

    function reorderQueue(ids) {
        if (!Array.isArray(ids) || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
            throw new HttpError(400, 'BAD_QUEUE_ORDER', 'Некорректный порядок очереди');
        }
        if (new Set(ids).size !== ids.length) {
            throw new HttpError(400, 'BAD_QUEUE_ORDER', 'В порядке очереди есть повторяющиеся элементы');
        }
        const current = db
            .prepare(
                `SELECT id FROM screenings
                 WHERE status = 'scheduled' AND queue_position IS NOT NULL AND queue_after_id IS NULL
                 ORDER BY queue_position ASC, id ASC`
            )
            .all()
            .map((r) => r.id);
        if (current.length !== ids.length || current.some((id) => !ids.includes(id))) {
            throw new HttpError(409, 'QUEUE_CHANGED', 'Очередь изменилась. Обновите страницу и попробуйте снова');
        }
        const now = Date.now();
        const tx = db.transaction(() => {
            const update = db.prepare('UPDATE screenings SET queue_position = ?, updated_at = ? WHERE id = ?');
            ids.forEach((id, index) => update.run(index + 1, now, id));
        });
        tx();
        return listQueue();
    }

    function collectDescendantIds(id) {
        return db
            .prepare(
                `WITH RECURSIVE chain(id) AS (
                    SELECT id FROM screenings WHERE queue_after_id = ? AND status = 'scheduled'
                    UNION ALL
                    SELECT s.id FROM screenings s JOIN chain c ON s.queue_after_id = c.id WHERE s.status = 'scheduled'
                 )
                 SELECT id FROM chain`
            )
            .all(Number(id))
            .map((row) => row.id);
    }

    function cancelQueuedDescendants(id, now, status = 'cancelled') {
        const ids = collectDescendantIds(id);
        if (!ids.length) return 0;
        const tx = db.transaction(() => {
            const update = db.prepare(
                `UPDATE screenings
                 SET status = ?, starts_at = ?, queue_after_id = NULL, queue_position = NULL, updated_at = ?
                 WHERE id = ? AND status = 'scheduled'`
            );
            for (const childId of ids) update.run(status, now, now, childId);
            renumberGeneralQueue();
        });
        tx();
        return ids.length;
    }

    function failQueuedItem(id, status = 'missed', now = Date.now()) {
        const row = getRow(id);
        if (!row) return 0;
        const ids = [row.id, ...collectDescendantIds(row.id)];
        const tx = db.transaction(() => {
            const update = db.prepare(
                `UPDATE screenings
                 SET status = ?, starts_at = ?, queue_after_id = NULL, queue_position = NULL, updated_at = ?
                 WHERE id = ? AND status = 'scheduled'`
            );
            let count = 0;
            for (const itemId of ids) {
                const info = update.run(status, now, now, itemId);
                if (info.changes > 0) count += 1;
            }
            renumberGeneralQueue();
            return count;
        });
        return tx();
    }

    function update(id, patch) {
        const row = getRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        if (['playing', 'completed'].includes(row.status)) {
            throw new HttpError(409, 'SCREENING_LOCKED', 'Нельзя изменить идущий или завершённый сеанс');
        }
        const queued = isPendingQueuedRow(row);
        if (queued) {
            const keys = Object.keys(patch).filter((key) => patch[key] !== undefined);
            if (keys.some((key) => key !== 'status')) {
                throw new HttpError(
                    409,
                    'SCREENING_QUEUED_EDIT',
                    'Фильм в очереди нельзя редактировать как сеанс — уберите его из очереди и добавьте заново'
                );
            }
            if (patch.status === 'cancelled') {
                const now = Date.now();
                const tx = db.transaction(() => {
                    const descendants = collectDescendantIds(row.id);
                    db.prepare(
                        `UPDATE screenings
                         SET status = 'cancelled', starts_at = ?, queue_after_id = NULL, queue_position = NULL, updated_at = ?
                         WHERE id = ?`
                    ).run(now, now, row.id);
                    const updateChild = db.prepare(
                        `UPDATE screenings
                         SET status = 'cancelled', starts_at = ?, queue_after_id = NULL, queue_position = NULL, updated_at = ?
                         WHERE id = ? AND status = 'scheduled'`
                    );
                    for (const childId of descendants) updateChild.run(now, now, childId);
                    renumberGeneralQueue();
                });
                tx();
                return getScreening(row.id);
            }
            return map(row);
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
        const now = Date.now();
        fields.push('updated_at = ?');
        values.push(now, row.id);
        const tx = db.transaction(() => {
            db.prepare(`UPDATE screenings SET ${fields.join(', ')} WHERE id = ?`).run(...values);
            if (patch.status === 'cancelled') cancelQueuedDescendants(row.id, now, 'cancelled');
        });
        tx();
        return getScreening(row.id);
    }

    function remove(id) {
        const row = getRow(id);
        if (!row) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
        if (row.status === 'playing') {
            throw new HttpError(409, 'SCREENING_PLAYING', 'Нельзя удалить идущий сеанс — сначала завершите показ');
        }
        const descendants = collectDescendantIds(row.id);
        const posterFiles = [row.custom_poster_file];
        if (descendants.length) {
            const placeholders = descendants.map(() => '?').join(',');
            const rows = db
                .prepare(`SELECT custom_poster_file FROM screenings WHERE id IN (${placeholders})`)
                .all(...descendants);
            for (const child of rows) posterFiles.push(child.custom_poster_file);
        }
        const tx = db.transaction(() => {
            db.prepare('DELETE FROM screenings WHERE id = ?').run(row.id);
            renumberGeneralQueue();
        });
        tx();
        for (const file of posterFiles) cleanupPoster(file);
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

    return {
        getScreening,
        listAll,
        listQueue,
        listPublic,
        listPublicQueue,
        create,
        enqueue,
        reorderQueue,
        renumberGeneralQueue,
        cancelQueuedDescendants,
        failQueuedItem,
        update,
        remove,
        setHiddenFromPublic
    };
}

module.exports = { createScreeningsService, mapScreening };
