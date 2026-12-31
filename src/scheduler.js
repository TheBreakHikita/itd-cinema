const { EventEmitter } = require('events');
const { getSettings } = require('./settings');
const { createScreeningsService } = require('./screenings');

function createScheduler({
    db,
    playback,
    screenings = null,
    getSettingsFn = () => getSettings(db),
    logger = console
}) {
    const events = new EventEmitter();
    const screeningsService = screenings || createScreeningsService(db);
    let timer = null;

    function findAnchoredCandidate(finishedScreeningId) {
        return (
            db
                .prepare(
                    `SELECT c.*, m.status AS media_status, m.duration_sec AS media_duration
                     FROM screenings c
                     JOIN media m ON m.id = c.media_id
                     JOIN screenings a ON a.id = c.queue_after_id
                     WHERE c.status = 'scheduled'
                       AND c.queue_after_id IS NOT NULL
                       AND m.source_type NOT IN ('alloha', 'iframe')
                       AND a.status = 'completed'
                     ORDER BY CASE WHEN c.queue_after_id = ? THEN 0 ELSE 1 END, c.id ASC
                     LIMIT 1`
                )
                .get(Number(finishedScreeningId) || 0) || null
        );
    }

    function findGeneralQueueCandidate() {
        return (
            db
                .prepare(
                    `SELECT c.*, m.status AS media_status, m.duration_sec AS media_duration
                     FROM screenings c
                     JOIN media m ON m.id = c.media_id
                     WHERE c.status = 'scheduled'
                       AND c.queue_after_id IS NULL
                       AND c.queue_position IS NOT NULL
                       AND m.source_type NOT IN ('alloha', 'iframe')
                     ORDER BY c.queue_position ASC, c.id ASC
                     LIMIT 1`
                )
                .get() || null
        );
    }

    function tryStartQueued(candidate, now, continueShow = false) {
        if (candidate.media_status !== 'ready' || !(Number(candidate.media_duration) > 0)) {
            logger.error(`Не удалось запустить фильм из очереди ${candidate.id}: фильм не готов`);
            screeningsService.failQueuedItem(candidate.id, 'missed', now);
            return 'failed';
        }
        try {
            playback.start({ mediaId: candidate.media_id, screeningId: candidate.id, continueShow }, now);
            return 'started';
        } catch (err) {
            logger.error(`Не удалось автоматически запустить фильм из очереди ${candidate.id}: ${err.message}`);
            screeningsService.failQueuedItem(candidate.id, 'missed', now);
            return 'failed';
        }
    }

    function check(now = Date.now(), { finishedScreeningId = null, continueShow = false } = {}) {
        let changed = false;
        let started = false;
        const continuing = Boolean(continueShow || finishedScreeningId);

        for (let attempt = 0; attempt < 20; attempt += 1) {
            const snapshot = playback.getSnapshot(now);
            if (snapshot.active) break;
            const candidate =
                findAnchoredCandidate(finishedScreeningId) || findGeneralQueueCandidate();
            if (!candidate) break;
            const result = tryStartQueued(candidate, now, continuing);
            if (result === 'started') {
                started = true;
                changed = true;
                break;
            }
            changed = true;
        }

        const due = db
            .prepare(
                `SELECT s.*, m.status AS media_status, m.duration_sec AS media_duration
                 FROM screenings s JOIN media m ON m.id = s.media_id
                 WHERE s.status = 'scheduled'
                   AND s.media_id IS NOT NULL
                   AND s.starts_at IS NOT NULL
                   AND s.auto_start = 1
                   AND s.queue_after_id IS NULL
                   AND s.queue_position IS NULL
                   AND m.source_type NOT IN ('alloha', 'iframe')
                   AND s.starts_at <= ?
                 ORDER BY s.starts_at ASC, s.id ASC`
            )
            .all(now);
        if (!due.length) {
            if (changed) events.emit('changed');
            return changed;
        }

        const graceMs = Math.max(0, Number(getSettingsFn().autoStartGraceMin) || 0) * 60 * 1000;
        const snapshot = playback.getSnapshot(now);

        if (!started && !snapshot.active) {
            const candidate = due.find((s) => s.media_status === 'ready' && Number(s.media_duration) > 0);
            if (candidate) {
                try {
                    playback.start({ mediaId: candidate.media_id, screeningId: candidate.id, continueShow: continuing }, now);
                    events.emit('changed');
                    return true;
                } catch (err) {
                    logger.error(`Не удалось автоматически запустить сеанс ${candidate.id}: ${err.message}`);
                }
            }
        }

        const markMissed = db.prepare(
            "UPDATE screenings SET status = 'missed', updated_at = ? WHERE id = ? AND status = 'scheduled'"
        );
        for (const s of due) {
            if (now - s.starts_at > graceMs) {
                const info = markMissed.run(now, s.id);
                if (info.changes > 0) changed = true;
            }
        }
        if (changed) events.emit('changed');
        return changed;
    }

    function start() {
        if (timer) return;
        timer = setInterval(() => {
            try {
                check();
            } catch (err) {
                logger.error(`Ошибка планировщика: ${err.message}`);
            }
        }, 5000);
        if (timer.unref) timer.unref();
    }

    function startWithInterval(intervalMs) {
        if (timer) return;
        timer = setInterval(() => {
            try {
                check();
            } catch (err) {
                logger.error(`Ошибка планировщика: ${err.message}`);
            }
        }, intervalMs);
        if (timer.unref) timer.unref();
    }

    function stop() {
        if (timer) clearInterval(timer);
        timer = null;
    }

    return { check, start, startWithInterval, stop, events, on: events.on.bind(events) };
}

module.exports = { createScheduler };
