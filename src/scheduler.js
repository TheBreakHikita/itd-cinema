const { EventEmitter } = require('events');
const { getSettings } = require('./settings');

function createScheduler({ db, playback, getSettingsFn = () => getSettings(db), logger = console }) {
    const events = new EventEmitter();
    let timer = null;

    function check(now = Date.now()) {
        const due = db
            .prepare(
                `SELECT s.*, m.status AS media_status, m.duration_sec AS media_duration
                 FROM screenings s JOIN media m ON m.id = s.media_id
                 WHERE s.status = 'scheduled' AND s.auto_start = 1 AND s.starts_at <= ?
                 ORDER BY s.starts_at ASC, s.id ASC`
            )
            .all(now);
        if (!due.length) return false;

        const graceMs = Math.max(0, Number(getSettingsFn().autoStartGraceMin) || 0) * 60 * 1000;
        const snapshot = playback.getSnapshot(now);

        if (!snapshot.active) {
            const candidate = due.find((s) => s.media_status === 'ready' && Number(s.media_duration) > 0);
            if (candidate) {
                try {
                    playback.start({ mediaId: candidate.media_id, screeningId: candidate.id }, now);
                    events.emit('changed');
                    return true;
                } catch (err) {
                    logger.error(`Не удалось автоматически запустить сеанс ${candidate.id}: ${err.message}`);
                }
            }
        }

        let changed = false;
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
