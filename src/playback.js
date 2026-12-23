const { EventEmitter } = require('events');
const { HttpError } = require('./errors');

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function createPlayback(db, { mediaBase = '' } = {}) {
    const events = new EventEmitter();
    const base = String(mediaBase || '').replace(/\/+$/, '');
    const changed = (snapshot) => events.emit('changed', snapshot);

    function getRow() {
        return db.prepare('SELECT * FROM playback WHERE id = 1').get() || null;
    }

    function inactiveSnapshot(now) {
        return {
            active: false,
            mediaId: null,
            screeningId: null,
            isPlaying: false,
            positionSec: 0,
            durationSec: 0,
            updatedAtMs: now,
            serverTimeMs: now,
            media: null
        };
    }

    function getSnapshot(now = Date.now()) {
        const row = getRow();
        if (!row) return inactiveSnapshot(now);
        const media = db
            .prepare('SELECT id, title, description, genre, duration_sec, poster_file, updated_at FROM media WHERE id = ?')
            .get(row.media_id);
        if (!media) return inactiveSnapshot(now);
        const elapsed = row.is_playing ? Math.max(0, now - row.updated_at) / 1000 : 0;
        const duration = Number(row.duration_sec) || 0;
        const pos = clamp(Number(row.position_sec) + elapsed, 0, duration);
        return {
            active: true,
            mediaId: row.media_id,
            screeningId: row.screening_id || null,
            isPlaying: Boolean(row.is_playing),
            positionSec: pos,
            durationSec: duration,
            updatedAtMs: row.updated_at,
            serverTimeMs: now,
            media: {
                id: media.id,
                title: media.title,
                description: media.description,
                genre: media.genre,
                durationSec: media.duration_sec,
                posterUrl: media.poster_file ? `${base}/media/${media.id}/poster.jpg?v=${media.updated_at}` : null,
                streamUrl: `${base}/media/${media.id}/playback.mp4?v=${media.updated_at}`
            }
        };
    }

    function start({ mediaId, screeningId = null }, now = Date.now()) {
        const media = db.prepare('SELECT * FROM media WHERE id = ?').get(Number(mediaId));
        if (!media) throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
        if (media.status !== 'ready') {
            throw new HttpError(409, 'MEDIA_NOT_READY', 'Фильм ещё не готов к показу');
        }
        const duration = Number(media.duration_sec) || 0;
        if (duration <= 0) {
            throw new HttpError(409, 'MEDIA_NO_DURATION', 'Не удалось определить длительность фильма');
        }
        let screening = null;
        if (screeningId) {
            screening = db.prepare('SELECT * FROM screenings WHERE id = ?').get(Number(screeningId));
            if (!screening) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
            if (screening.media_id !== media.id) {
                throw new HttpError(400, 'SCREENING_MEDIA_MISMATCH', 'Сеанс относится к другому фильму');
            }
            if (!['scheduled', 'missed', 'playing'].includes(screening.status)) {
                throw new HttpError(409, 'SCREENING_NOT_STARTABLE', 'Этот сеанс нельзя запустить');
            }
        }

        const tx = db.transaction(() => {
            const previous = getRow();
            if (previous && previous.screening_id && previous.screening_id !== (screeningId || null)) {
                db.prepare(
                    "UPDATE screenings SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'playing'"
                ).run(now, previous.screening_id);
            }
            if (screening) {
                if (screening.queue_after_id !== null || screening.queue_position !== null) {
                    db.prepare(
                        `UPDATE screenings
                         SET status = 'playing', starts_at = ?, queue_after_id = NULL, queue_position = NULL, updated_at = ?
                         WHERE id = ?`
                    ).run(now, now, screening.id);
                } else {
                    db.prepare("UPDATE screenings SET status = 'playing', updated_at = ? WHERE id = ?").run(
                        now,
                        screening.id
                    );
                }
            }
            db.prepare(
                `INSERT INTO playback (id, media_id, screening_id, is_playing, position_sec, updated_at, duration_sec)
                 VALUES (1, ?, ?, 1, 0, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET
                    media_id = excluded.media_id,
                    screening_id = excluded.screening_id,
                    is_playing = 1,
                    position_sec = 0,
                    updated_at = excluded.updated_at,
                    duration_sec = excluded.duration_sec`
            ).run(media.id, screening ? screening.id : null, now, duration);
        });
        tx();
        const snapshot = getSnapshot(now);
        changed(snapshot);
        if (screening) events.emit('scheduleChanged');
        return snapshot;
    }

    function pause(now = Date.now()) {
        const row = getRow();
        if (!row) throw new HttpError(409, 'NOT_PLAYING', 'Сейчас ничего не показывается');
        const snapshot = getSnapshot(now);
        db.prepare('UPDATE playback SET is_playing = 0, position_sec = ?, updated_at = ? WHERE id = 1').run(
            clamp(snapshot.positionSec, 0, snapshot.durationSec),
            now
        );
        const next = getSnapshot(now);
        changed(next);
        return next;
    }

    function resume(now = Date.now()) {
        const row = getRow();
        if (!row) throw new HttpError(409, 'NOT_PLAYING', 'Сейчас ничего не показывается');
        const snapshot = getSnapshot(now);
        if (snapshot.durationSec > 0 && snapshot.positionSec >= snapshot.durationSec) {
            db.prepare('UPDATE playback SET position_sec = 0, is_playing = 1, updated_at = ? WHERE id = 1').run(now);
        } else {
            db.prepare('UPDATE playback SET is_playing = 1, updated_at = ? WHERE id = 1').run(now);
        }
        const next = getSnapshot(now);
        changed(next);
        return next;
    }

    function finish(now = Date.now(), { completed = true } = {}) {
        const row = getRow();
        if (!row) return inactiveSnapshot(now);
        const screeningId = row.screening_id || null;
        let screeningChanged = false;
        const tx = db.transaction(() => {
            if (screeningId) {
                const info = db
                    .prepare(
                        "UPDATE screenings SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'playing'"
                    )
                    .run(now, screeningId);
                screeningChanged = info.changes > 0;
            }
            db.prepare('DELETE FROM playback WHERE id = 1').run();
        });
        tx();
        const snapshot = inactiveSnapshot(now);
        changed(snapshot);
        if (screeningChanged) events.emit('scheduleChanged');
        events.emit('ended', { screeningId, snapshot, completed: Boolean(completed) });
        return snapshot;
    }

    function seek(positionSec, now = Date.now()) {
        const row = getRow();
        if (!row) throw new HttpError(409, 'NOT_PLAYING', 'Сейчас ничего не показывается');
        const duration = Number(row.duration_sec) || 0;
        const target = clamp(Number(positionSec), 0, duration);
        if (row.is_playing && duration > 0 && target >= duration) {
            return finish(now);
        }
        db.prepare('UPDATE playback SET position_sec = ?, updated_at = ? WHERE id = 1').run(target, now);
        const next = getSnapshot(now);
        changed(next);
        return next;
    }

    function tick(now = Date.now()) {
        const row = getRow();
        if (!row) return false;
        if (!row.is_playing) return false;
        const duration = Number(row.duration_sec) || 0;
        if (duration <= 0) return false;
        const pos = Number(row.position_sec) + Math.max(0, now - row.updated_at) / 1000;
        if (pos >= duration) {
            finish(now);
            return true;
        }
        return false;
    }

    return {
        events,
        on: events.on.bind(events),
        getSnapshot,
        start,
        pause,
        resume,
        seek,
        finish,
        tick
    };
}

module.exports = { createPlayback, clamp };
