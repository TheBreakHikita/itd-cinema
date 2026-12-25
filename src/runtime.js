const fs = require('fs');
const http = require('http');
const { EventEmitter } = require('events');
const { openDb } = require('./db');
const { createAuth } = require('./auth');
const { HttpError } = require('./errors');
const { createMediaService } = require('./media');
const { createAfishaService } = require('./afisha');
const { createScreeningsService } = require('./screenings');
const { createPlayback } = require('./playback');
const { createScheduler } = require('./scheduler');
const { createEncodersService } = require('./encoders');
const { createPresence } = require('./presence');
const { createStreamSlots } = require('./streamSlots');
const { createRestrictions } = require('./restrictions');
const { createApp } = require('./app');
const { attachRealtime } = require('./realtime');
const { getSettings } = require('./settings');

function cleanupStaleIncoming(dir, maxAgeMs = 24 * 60 * 60 * 1000) {
    const now = Date.now();
    let removed = 0;
    try {
        for (const entry of fs.readdirSync(dir)) {
            const full = path.join(dir, entry);
            try {
                const stat = fs.statSync(full);
                if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
                    fs.rmSync(full, { force: true });
                    removed += 1;
                }
            } catch {
                // ignore individual entry
            }
        }
    } catch {
        // ignore missing dir
    }
    return removed;
}

async function buildRuntime(config, { logger = console } = {}) {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.mkdirSync(config.mediaDir, { recursive: true });
    fs.mkdirSync(config.workDir, { recursive: true });
    fs.mkdirSync(config.incomingDir, { recursive: true });
    cleanupStaleIncoming(config.incomingDir);

    const db = openDb(config.dbPath, { mediaDir: config.mediaDir });
    const auth = createAuth({ db, config });
    await auth.bootstrapAdmin(config.adminPassword, logger);
    auth.purgeExpiredSessions();

    const bus = new EventEmitter();
    const mediaBase = config.selfOrigin || '';
    const afisha = createAfishaService({ db, config, HttpError, mediaBase });
    const removePosterFile = (file) => afisha.removeImage(file);
    const media = createMediaService({ db, config, HttpError, removePosterFile });
    const screenings = createScreeningsService(db, { mediaBase, removePosterFile });
    const playback = createPlayback(db, { mediaBase });
    const encoders = createEncodersService({ db, config, logger });
    const presence = createPresence();
    const streamSlots = createStreamSlots();
    const restrictions = createRestrictions({ db });
    const scheduler = createScheduler({
        db,
        playback,
        screenings,
        getSettingsFn: () => getSettings(db),
        logger
    });

    playback.on('changed', (snapshot) => bus.emit('playback:changed', snapshot));
    playback.on('scheduleChanged', () => bus.emit('schedule:changed'));
    scheduler.on('changed', () => bus.emit('schedule:changed'));
    playback.on('ended', (payload) => {
        try {
            scheduler.check(Date.now(), {
                finishedScreeningId: payload && payload.screeningId,
                continueShow: true
            });
        } catch (err) {
            logger.error(`Ошибка запуска следующего фильма: ${err.message}`);
        }
    });

    const app = createApp({
        config,
        db,
        auth,
        media,
        screenings,
        playback,
        presence,
        streamSlots,
        restrictions,
        bus,
        afisha,
        scheduler,
        encoders
    });
    const server = http.createServer(app);
    server.requestTimeout = 6 * 60 * 60 * 1000;
    server.headersTimeout = 65 * 1000;
    const realtime = attachRealtime({ server, db, config, auth, presence, restrictions, bus, streamSlots });

    const timers = [];
    let started = false;

    function mediaSignatures() {
        const rows = db
            .prepare(
                'SELECT id, status, progress, title, poster_file, duration_sec, updated_at, cancel_requested, kind FROM media ORDER BY id'
            )
            .all();
        return {
            admin: rows
                .map(
                    (r) =>
                        `${r.id}:${r.status}:${r.progress}:${r.updated_at}:${r.title}:${r.cancel_requested}`
                )
                .join('|'),
            schedule: rows
                .filter((r) => r.status === 'ready' && (r.kind || 'movie') === 'movie')
                .map((r) => `${r.id}:${r.title}:${r.poster_file}:${r.updated_at}`)
                .join('|')
        };
    }

    function start() {
        if (started) return;
        started = true;
        let last = mediaSignatures();
        let lastIncomingSweep = Date.now();

        const tickTimer = setInterval(() => {
            try {
                playback.tick();
            } catch (err) {
                logger.error(`Ошибка тика показа: ${err.message}`);
            }
        }, config.playbackTickMs);
        timers.push(tickTimer);

        scheduler.startWithInterval(config.schedulerIntervalMs);

        const refreshTimer = setInterval(() => {
            try {
                if (Date.now() - lastIncomingSweep > 60 * 60 * 1000) {
                    lastIncomingSweep = Date.now();
                    cleanupStaleIncoming(config.incomingDir);
                    restrictions.purgeExpired();
                }
                const next = mediaSignatures();
                if (next.admin !== last.admin) {
                    bus.emit('admin:refresh');
                    last.admin = next.admin;
                }
                if (next.schedule !== last.schedule) {
                    bus.emit('schedule:changed');
                    last.schedule = next.schedule;
                }
            } catch (err) {
                logger.error(`Ошибка опроса медиатеки: ${err.message}`);
            }
        }, config.refreshPollMs);
        if (refreshTimer.unref) refreshTimer.unref();
        timers.push(refreshTimer);
    }

    async function stop() {
        for (const timer of timers) clearInterval(timer);
        timers.length = 0;
        scheduler.stop();
        await realtime.close();
        await new Promise((resolve) => {
            if (!server.listening) return resolve();
            server.close(() => resolve());
        });
        try {
            db.close();
        } catch {
            // ignore
        }
    }

    return {
        config,
        db,
        auth,
        bus,
        media,
        afisha,
        screenings,
        playback,
        scheduler,
        encoders,
        presence,
        streamSlots,
        restrictions,
        app,
        server,
        realtime,
        start,
        stop
    };
}

module.exports = { buildRuntime };
