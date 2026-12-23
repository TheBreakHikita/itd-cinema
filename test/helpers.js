const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig } = require('../src/config');
const { buildRuntime } = require('../src/runtime');

const ADMIN_PASSWORD = 'test-admin-password-123';

function makeConfig(overrides = {}) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itd-cinema-test-'));
    const env = {
        NODE_ENV: 'test',
        DATA_DIR: dataDir,
        PUBLIC_ORIGIN: 'http://localhost:3000',
        ADMIN_USERNAME: 'admin',
        ADMIN_PASSWORD,
        MIN_FREE_DISK_MB: '1',
        SCHEDULER_INTERVAL_MS: '60000',
        PLAYBACK_TICK_MS: '60000',
        REFRESH_POLL_MS: '60000',
        ...overrides
    };
    return loadConfig(env);
}

async function makeRuntime(overrides = {}) {
    const config = makeConfig(overrides);
    const silentLogger = { log() {}, warn() {}, error() {} };
    const runtime = await buildRuntime(config, { logger: silentLogger });
    runtime.cleanup = async () => {
        try {
            await runtime.stop();
        } catch {
            // ignore
        }
        try {
            fs.rmSync(config.dataDir, { recursive: true, force: true });
        } catch {
            // ignore
        }
    };
    return runtime;
}

function insertMedia(db, overrides = {}) {
    const now = Date.now();
    const row = {
        title: 'Тестовый фильм',
        description: '',
        genre: 'Тест',
        kind: 'movie',
        source_type: 'upload',
        status: 'ready',
        duration_sec: 100,
        playback_file: '1/playback.mp4',
        poster_file: null,
        updated_at: now,
        created_at: now,
        ...overrides
    };
    const info = db
        .prepare(
            `INSERT INTO media (title, title_auto, description, genre, kind, source_type, source_url, original_name,
                playback_file, poster_file, duration_sec, width, height, size_bytes, status, progress, error,
                created_at, updated_at)
             VALUES (@title, 0, @description, @genre, @kind, @source_type, NULL, NULL, @playback_file, @poster_file,
                @duration_sec, 1920, 1080, 1000, @status, 0, NULL, @created_at, @updated_at)`
        )
        .run(row);
    return Number(info.lastInsertRowid);
}

function insertScreening(db, mediaId, startsAt, overrides = {}) {
    const now = Date.now();
    const data = {
        media_id: mediaId,
        starts_at: startsAt,
        auto_start: 1,
        title_override: null,
        genre_override: null,
        queue_after_id: null,
        queue_position: null,
        status: 'scheduled',
        created_at: now,
        updated_at: now,
        ...overrides
    };
    const info = db
        .prepare(
            `INSERT INTO screenings (media_id, starts_at, auto_start, title_override, genre_override,
                queue_after_id, queue_position, status, created_at, updated_at)
             VALUES (@media_id, @starts_at, @auto_start, @title_override, @genre_override,
                @queue_after_id, @queue_position, @status, @created_at, @updated_at)`
        )
        .run(data);
    return Number(info.lastInsertRowid);
}

module.exports = { ADMIN_PASSWORD, makeConfig, makeRuntime, insertMedia, insertScreening };
