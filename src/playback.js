const { EventEmitter } = require('events');
const { HttpError } = require('./errors');
const { getSettings } = require('./settings');
const { listActiveAdMediaRows, getAdMediaRow, parseAdQueue } = require('./ads');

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
            phase: null,
            isPlaying: false,
            positionSec: 0,
            durationSec: 0,
            updatedAtMs: now,
            serverTimeMs: now,
            media: null,
            intro: null,
            ad: null
        };
    }

    function activeIntro() {
        const settings = getSettings(db);
        if (!settings.introMediaId) return null;
        const row = db
            .prepare(
                "SELECT * FROM media WHERE id = ? AND kind = 'intro' AND status = 'ready' AND duration_sec > 0"
            )
            .get(Number(settings.introMediaId));
        return row || null;
    }

    function mediaUrl(row) {
        return `${base}/media/${row.id}/playback.mp4?v=${row.updated_at}`;
    }

    function getSnapshot(now = Date.now()) {
        const row = getRow();
        if (!row) return inactiveSnapshot(now);
        const media = db
            .prepare('SELECT * FROM media WHERE id = ?')
            .get(row.media_id);
        if (!media) return inactiveSnapshot(now);
        const phase =
            row.phase === 'ad' && row.ad_media_id
                ? 'ad'
                : row.phase === 'intro' && row.intro_media_id
                  ? 'intro'
                  : 'feature';
        const intro =
            phase === 'intro'
                ? db.prepare('SELECT * FROM media WHERE id = ?').get(row.intro_media_id) || null
                : null;
        if (phase === 'intro' && !intro) return inactiveSnapshot(now);
        const adRow = phase === 'ad' ? getAdMediaRow(db, row.ad_media_id) : null;
        if (phase === 'ad' && !adRow) return inactiveSnapshot(now);
        const elapsed = row.is_playing ? Math.max(0, now - row.updated_at) / 1000 : 0;
        const duration = Number(row.duration_sec) || 0;
        const pos = clamp(Number(row.position_sec) + elapsed, 0, duration);
        const streamSource = phase === 'ad' ? adRow : phase === 'intro' ? intro : media;
        const posterSource =
            phase === 'ad' && adRow.poster_file
                ? adRow
                : phase === 'intro' && intro.poster_file
                  ? intro
                  : media;
        const adQueue = parseAdQueue(row.ad_queue_json);
        const adTotal = Number(row.ad_total) || 1 + adQueue.length;
        const adIndex = Number(row.ad_index) || Math.max(1, adTotal - adQueue.length);
        return {
            active: true,
            mediaId: row.media_id,
            screeningId: row.screening_id || null,
            phase,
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
                posterUrl: posterSource.poster_file
                    ? `${base}/media/${posterSource.id}/poster.jpg?v=${posterSource.updated_at}`
                    : null,
                streamUrl: mediaUrl(streamSource)
            },
            intro:
                phase === 'intro'
                    ? {
                          id: intro.id,
                          title: intro.title,
                          durationSec: intro.duration_sec,
                          streamUrl: mediaUrl(intro)
                      }
                    : null,
            ad:
                phase === 'ad'
                    ? {
                          id: adRow.id,
                          adId: adRow.ad_id,
                          title: adRow.title,
                          durationSec: adRow.duration_sec,
                          streamUrl: mediaUrl(adRow),
                          emoji: adRow.ad_emoji || '',
                          nickname: adRow.ad_nickname || '',
                          linkUrl: adRow.ad_link_url || '',
                          position: adIndex,
                          total: adTotal
                      }
                    : null
        };
    }

    function transitionToFeature(row, now) {
        const movie = db.prepare('SELECT duration_sec FROM media WHERE id = ?').get(row.media_id);
        const movieDuration = Number(movie && movie.duration_sec) || 0;
        db.prepare(
            `UPDATE playback
             SET phase = 'feature', intro_media_id = NULL, ad_media_id = NULL, ad_queue_json = '[]',
                 ad_index = 0, ad_total = 0, position_sec = 0, updated_at = ?, duration_sec = ?
             WHERE id = 1`
        ).run(now, movieDuration);
    }

    function advancePreRoll(row, now) {
        if (row.phase === 'ad') {
            const queue = parseAdQueue(row.ad_queue_json);
            while (queue.length) {
                const nextId = queue.shift();
                const ad = getAdMediaRow(db, nextId);
                if (ad && ad.status === 'ready' && Number(ad.duration_sec) > 0) {
                    db.prepare(
                        `UPDATE playback
                         SET phase = 'ad', ad_media_id = ?, ad_queue_json = ?, ad_index = ?,
                             position_sec = 0, updated_at = ?, duration_sec = ?
                         WHERE id = 1`
                    ).run(nextId, JSON.stringify(queue), Number(row.ad_index) + 1, now, Number(ad.duration_sec));
                    return;
                }
            }
            if (row.intro_media_id) {
                const intro = db.prepare('SELECT * FROM media WHERE id = ?').get(row.intro_media_id);
                if (intro && intro.status === 'ready' && Number(intro.duration_sec) > 0) {
                    db.prepare(
                        `UPDATE playback
                         SET phase = 'intro', ad_media_id = NULL, ad_queue_json = '[]', ad_index = 0, ad_total = 0,
                             position_sec = 0, updated_at = ?, duration_sec = ?
                         WHERE id = 1`
                    ).run(now, Number(intro.duration_sec));
                    return;
                }
            }
            transitionToFeature(row, now);
            return;
        }
        if (row.phase === 'intro') {
            transitionToFeature(row, now);
        }
    }

    function start({ mediaId, screeningId = null, continueShow = false }, now = Date.now()) {
        const media = db.prepare('SELECT * FROM media WHERE id = ?').get(Number(mediaId));
        if (!media || (media.kind || 'movie') !== 'movie') {
            throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Фильм не найден');
        }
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

        const previous = getRow();
        const canPreRoll = !continueShow && !previous;
        const intro = canPreRoll ? activeIntro() : null;
        const ads = canPreRoll ? listActiveAdMediaRows(db) : [];
        let phase = 'feature';
        let phaseDuration = duration;
        let introMediaId = null;
        let adMediaId = null;
        let adQueueJson = '[]';
        let adIndex = 0;
        let adTotal = 0;
        if (ads.length) {
            const firstAd = ads[0];
            phase = 'ad';
            phaseDuration = Number(firstAd.duration_sec);
            adMediaId = firstAd.id;
            adQueueJson = JSON.stringify(ads.slice(1).map((ad) => ad.id));
            adIndex = 1;
            adTotal = ads.length;
            introMediaId = intro ? intro.id : null;
        } else if (intro) {
            phase = 'intro';
            phaseDuration = Number(intro.duration_sec);
            introMediaId = intro.id;
        }

        const tx = db.transaction(() => {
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
                `INSERT INTO playback
                    (id, media_id, screening_id, intro_media_id, ad_media_id, ad_queue_json, ad_index, ad_total,
                     phase, is_playing, position_sec, updated_at, duration_sec)
                 VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET
                    media_id = excluded.media_id,
                    screening_id = excluded.screening_id,
                    intro_media_id = excluded.intro_media_id,
                    ad_media_id = excluded.ad_media_id,
                    ad_queue_json = excluded.ad_queue_json,
                    ad_index = excluded.ad_index,
                    ad_total = excluded.ad_total,
                    phase = excluded.phase,
                    is_playing = 1,
                    position_sec = 0,
                    updated_at = excluded.updated_at,
                    duration_sec = excluded.duration_sec`
            ).run(
                media.id,
                screening ? screening.id : null,
                introMediaId,
                adMediaId,
                adQueueJson,
                adIndex,
                adTotal,
                phase,
                now,
                phaseDuration
            );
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
        if ((snapshot.phase === 'ad' || snapshot.phase === 'intro') && snapshot.durationSec > 0 && snapshot.positionSec >= snapshot.durationSec) {
            advancePreRoll(row, now);
            db.prepare('UPDATE playback SET is_playing = 1, updated_at = ? WHERE id = 1').run(now);
        } else if (snapshot.phase === 'feature' && snapshot.durationSec > 0 && snapshot.positionSec >= snapshot.durationSec) {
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
        if (row.phase === 'ad' || row.phase === 'intro') {
            if (row.is_playing && duration > 0 && target >= duration) {
                advancePreRoll(row, now);
                const next = getSnapshot(now);
                changed(next);
                return next;
            }
            db.prepare('UPDATE playback SET position_sec = ?, updated_at = ? WHERE id = 1').run(target, now);
            const next = getSnapshot(now);
            changed(next);
            return next;
        }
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
            if (row.phase === 'ad' || row.phase === 'intro') {
                advancePreRoll(row, now);
                changed(getSnapshot(now));
                return true;
            }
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
