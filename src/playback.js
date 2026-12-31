const { EventEmitter } = require('events');
const { HttpError } = require('./errors');
const { getSettings } = require('./settings');
const { listActiveAdMediaRows, getAdMediaRow, parseAdQueue } = require('./ads');
const { isManualEmbedRow, externalDescriptorFromRow } = require('./media');

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function shuffleArray(items) {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

function localDateKey(ms, timeZone) {
    try {
        return new Intl.DateTimeFormat('sv-SE', {
            timeZone: timeZone || 'Europe/Moscow',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date(Number(ms) || Date.now()));
    } catch {
        return new Intl.DateTimeFormat('sv-SE', {
            timeZone: 'UTC',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date(Number(ms) || Date.now()));
    }
}

function createPlayback(db, { mediaBase = '' } = {}) {
    const events = new EventEmitter();
    const base = String(mediaBase || '').replace(/\/+$/, '');
    const changed = (snapshot) => events.emit('changed', snapshot);

    function getRow() {
        return db.prepare('SELECT * FROM playback WHERE id = 1').get() || null;
    }

    function isCurrentManualEmbed(row) {
        if (!row || !row.media_id) return false;
        const media = db.prepare('SELECT source_type FROM media WHERE id = ?').get(row.media_id);
        return isManualEmbedRow(media);
    }

    function assertControllable(row) {
        if (isCurrentManualEmbed(row)) {
            throw new HttpError(
                409,
                'SOURCE_MANUAL_ONLY',
                'Этим плеером нельзя управлять из показа: доступны только запуск и завершение'
            );
        }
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
            ad: null,
            next: null
        };
    }

    function getIntroRow(id) {
        const row = db
            .prepare(
                "SELECT * FROM media WHERE id = ? AND kind = 'intro' AND status = 'ready' AND duration_sec > 0"
            )
            .get(Number(id));
        return row || null;
    }

    function activeIntros() {
        const settings = getSettings(db);
        const ids = Array.isArray(settings.introMediaIds) ? settings.introMediaIds : [];
        const result = [];
        const seen = new Set();
        for (const id of ids) {
            const numericId = Number(id);
            if (!Number.isInteger(numericId) || numericId <= 0 || seen.has(numericId)) continue;
            seen.add(numericId);
            const row = getIntroRow(numericId);
            if (row) result.push(row);
        }
        return result;
    }

    function activeIntro() {
        return activeIntros()[0] || null;
    }

    function mediaUrl(row) {
        return `${base}/media/${row.id}/playback.mp4?v=${row.updated_at}`;
    }

    function posterUrl(row) {
        return row && row.poster_file ? `${base}/media/${row.id}/poster.jpg?v=${row.updated_at}` : null;
    }

    function sourceDescriptor(phase, row) {
        return {
            phase,
            mediaId: row.id,
            streamUrl: mediaUrl(row),
            posterUrl: posterUrl(row),
            durationSec: Number(row.duration_sec) || 0
        };
    }

    function findReadyAd(queue) {
        while (queue.length) {
            const id = queue.shift();
            const ad = getAdMediaRow(db, id);
            if (ad && ad.status === 'ready' && Number(ad.duration_sec) > 0) return ad;
        }
        return null;
    }

    function findReadyIntro(queue) {
        while (queue.length) {
            const id = queue.shift();
            const intro = getIntroRow(id);
            if (intro) return intro;
        }
        return null;
    }

    function nextDescriptor(row, phase, media) {
        if (phase === 'ad') {
            const nextAd = findReadyAd(parseAdQueue(row.ad_queue_json));
            if (nextAd) return sourceDescriptor('ad', nextAd);
            const nextIntro = findReadyIntro(parseAdQueue(row.intro_queue_json));
            if (nextIntro) return sourceDescriptor('intro', nextIntro);
            return media ? sourceDescriptor('feature', media) : null;
        }
        if (phase === 'intro') {
            const nextIntro = findReadyIntro(parseAdQueue(row.intro_queue_json));
            if (nextIntro) return sourceDescriptor('intro', nextIntro);
            return media ? sourceDescriptor('feature', media) : null;
        }
        return null;
    }

    function isBlockShownToday(key, settings, now) {
        const row = db.prepare('SELECT last_shown_at FROM pre_roll_state WHERE key = ?').get(key);
        if (!row) return false;
        return localDateKey(row.last_shown_at, settings.timezone) === localDateKey(now, settings.timezone);
    }

    function markBlockShown(key, now) {
        db.prepare(
            `INSERT INTO pre_roll_state (key, last_shown_at) VALUES (?, ?)
             ON CONFLICT(key) DO UPDATE SET last_shown_at = excluded.last_shown_at`
        ).run(key, now);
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
        const adTotal = Number(row.ad_total) || (row.ad_media_id ? 1 + adQueue.length : 0);
        const adIndex = Number(row.ad_index) || (row.ad_media_id ? Math.max(1, adTotal - adQueue.length) : 0);
        const introQueue = parseAdQueue(row.intro_queue_json);
        const introTotal = Number(row.intro_total) || (row.intro_media_id ? 1 + introQueue.length : 0);
        const introIndex =
            Number(row.intro_index) || (row.intro_media_id ? Math.max(1, introTotal - introQueue.length) : 0);
        const external = externalDescriptorFromRow(media);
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
                streamUrl: external ? null : mediaUrl(streamSource),
                ...(external ? { external } : {})
            },
            intro:
                phase === 'intro'
                    ? {
                          id: intro.id,
                          title: intro.title,
                          durationSec: intro.duration_sec,
                          streamUrl: mediaUrl(intro),
                          position: introIndex,
                          total: introTotal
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
                    : null,
            next: nextDescriptor(row, phase, media)
        };
    }

    function transitionToFeature(row, now) {
        const movie = db.prepare('SELECT duration_sec FROM media WHERE id = ?').get(row.media_id);
        const movieDuration = Number(movie && movie.duration_sec) || 0;
        db.prepare(
            `UPDATE playback
             SET phase = 'feature', intro_media_id = NULL, ad_media_id = NULL, ad_queue_json = '[]',
                 ad_index = 0, ad_total = 0, intro_queue_json = '[]', intro_index = 0, intro_total = 0,
                 position_sec = 0, updated_at = ?, duration_sec = ?
             WHERE id = 1`
        ).run(now, movieDuration);
    }

    function advancePreRoll(row, now) {
        if (row.phase === 'ad') {
            const adQueue = parseAdQueue(row.ad_queue_json);
            const ad = findReadyAd(adQueue);
            if (ad) {
                db.prepare(
                    `UPDATE playback
                     SET phase = 'ad', ad_media_id = ?, ad_queue_json = ?, ad_index = ?,
                         position_sec = 0, updated_at = ?, duration_sec = ?
                     WHERE id = 1`
                ).run(ad.id, JSON.stringify(adQueue), Number(row.ad_index) + 1, now, Number(ad.duration_sec));
                return;
            }
            const introQueue = parseAdQueue(row.intro_queue_json);
            const intro = findReadyIntro(introQueue);
            if (intro) {
                markBlockShown('intros', now);
                db.prepare(
                    `UPDATE playback
                     SET phase = 'intro', ad_media_id = NULL, ad_queue_json = '[]', ad_index = 0, ad_total = 0,
                         intro_media_id = ?, intro_queue_json = ?, intro_index = ?,
                         position_sec = 0, updated_at = ?, duration_sec = ?
                     WHERE id = 1`
                ).run(
                    intro.id,
                    JSON.stringify(introQueue),
                    Number(row.intro_index) + 1,
                    now,
                    Number(intro.duration_sec)
                );
                return;
            }
            transitionToFeature(row, now);
            return;
        }
        if (row.phase === 'intro') {
            const introQueue = parseAdQueue(row.intro_queue_json);
            const intro = findReadyIntro(introQueue);
            if (intro) {
                db.prepare(
                    `UPDATE playback
                     SET phase = 'intro', intro_media_id = ?, intro_queue_json = ?, intro_index = ?,
                         position_sec = 0, updated_at = ?, duration_sec = ?
                     WHERE id = 1`
                ).run(intro.id, JSON.stringify(introQueue), Number(row.intro_index) + 1, now, Number(intro.duration_sec));
                return;
            }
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
        const manualEmbed = isManualEmbedRow(media);
        const duration = manualEmbed ? 0 : Number(media.duration_sec) || 0;
        if (!manualEmbed && duration <= 0) {
            throw new HttpError(409, 'MEDIA_NO_DURATION', 'Не удалось определить длительность фильма');
        }
        let screening = null;
        if (screeningId) {
            if (manualEmbed) {
                throw new HttpError(
                    409,
                    'SOURCE_MANUAL_ONLY',
                    'Встроенный плеер запускается только вручную из раздела «Эфир»'
                );
            }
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
        const canPreRoll = !continueShow && !previous && !manualEmbed;
        const settings = getSettings(db);
        let ads = [];
        let intros = [];
        if (canPreRoll) {
            if (!(settings.adsOncePerDay && isBlockShownToday('ads', settings, now))) {
                ads = listActiveAdMediaRows(db);
                if (settings.shuffleAds && ads.length > 1) ads = shuffleArray(ads);
            }
            if (!(settings.introsOncePerDay && isBlockShownToday('intros', settings, now))) {
                intros = activeIntros();
                if (settings.shuffleIntros && intros.length > 1) intros = shuffleArray(intros);
            }
        }
        let phase = 'feature';
        let phaseDuration = duration;
        let introMediaId = null;
        let adMediaId = null;
        let adQueueJson = '[]';
        let adIndex = 0;
        let adTotal = 0;
        let introQueueJson = '[]';
        let introIndex = 0;
        let introTotal = 0;
        let markAdsShown = false;
        let markIntrosShown = false;
        if (ads.length) {
            const firstAd = ads[0];
            phase = 'ad';
            phaseDuration = Number(firstAd.duration_sec);
            adMediaId = firstAd.id;
            adQueueJson = JSON.stringify(ads.slice(1).map((ad) => ad.id));
            adIndex = 1;
            adTotal = ads.length;
            introQueueJson = JSON.stringify(intros.map((intro) => intro.id));
            introIndex = 0;
            introTotal = intros.length;
            markAdsShown = true;
        } else if (intros.length) {
            const firstIntro = intros[0];
            phase = 'intro';
            phaseDuration = Number(firstIntro.duration_sec);
            introMediaId = firstIntro.id;
            introQueueJson = JSON.stringify(intros.slice(1).map((intro) => intro.id));
            introIndex = 1;
            introTotal = intros.length;
            markIntrosShown = true;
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
            if (markAdsShown) markBlockShown('ads', now);
            if (markIntrosShown) markBlockShown('intros', now);
            db.prepare(
                `INSERT INTO playback
                    (id, media_id, screening_id, intro_media_id, ad_media_id, ad_queue_json, ad_index, ad_total,
                     intro_queue_json, intro_index, intro_total, phase, is_playing, position_sec, updated_at,
                     duration_sec)
                 VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET
                    media_id = excluded.media_id,
                    screening_id = excluded.screening_id,
                    intro_media_id = excluded.intro_media_id,
                    ad_media_id = excluded.ad_media_id,
                    ad_queue_json = excluded.ad_queue_json,
                    ad_index = excluded.ad_index,
                    ad_total = excluded.ad_total,
                    intro_queue_json = excluded.intro_queue_json,
                    intro_index = excluded.intro_index,
                    intro_total = excluded.intro_total,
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
                introQueueJson,
                introIndex,
                introTotal,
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
        assertControllable(row);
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
        assertControllable(row);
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
        assertControllable(row);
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

module.exports = { createPlayback, clamp, shuffleArray, localDateKey };
