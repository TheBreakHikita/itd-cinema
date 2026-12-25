const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime, insertMedia, insertScreening } = require('./helpers');
const { openDb } = require('../src/db');
const { runProcess, processMediaJob, claimNext, cleanupStartupJobs, CancelledError } = require('../src/worker');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

test('БД: миграция старой базы добавляет новые колонки и таблицы без потери данных', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itd-cinema-migrate-'));
    const dbPath = path.join(dir, 'old.sqlite');
    let db = null;
    try {
        const raw = new Database(dbPath);
        raw.exec(`
            CREATE TABLE media (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE screenings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                media_id INTEGER NOT NULL,
                starts_at INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'scheduled',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO media (title, status, created_at, updated_at) VALUES ('Старый фильм', 'ready', 1, 1);
            INSERT INTO screenings (media_id, starts_at, status, created_at, updated_at) VALUES (1, 1000, 'completed', 1, 1);
        `);
        raw.close();

        db = openDb(dbPath);
        const mediaColumns = db.prepare('PRAGMA table_info(media)').all().map((c) => c.name);
        const screeningColumns = db.prepare('PRAGMA table_info(screenings)').all().map((c) => c.name);
        const chatColumns = db.prepare('PRAGMA table_info(chat_messages)').all().map((c) => c.name);
        const tables = db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all()
            .map((r) => r.name);
        assert.ok(mediaColumns.includes('cancel_requested'));
        assert.ok(screeningColumns.includes('hidden_from_public'));
        assert.ok(screeningColumns.includes('custom_poster_file'));
        assert.ok(chatColumns.includes('author_emoji'));
        assert.ok(tables.includes('afisha_posters'));
        assert.ok(tables.includes('ip_mutes'));
        assert.ok(tables.includes('ip_bans'));
        const oldMedia = db.prepare('SELECT * FROM media WHERE id = 1').get();
        assert.equal(oldMedia.title, 'Старый фильм');
        assert.equal(oldMedia.cancel_requested, 0);
        const oldScreening = db.prepare('SELECT * FROM screenings WHERE id = 1').get();
        assert.equal(oldScreening.hidden_from_public, 0);
        db.close();
        db = null;
    } finally {
        if (db && db.open) db.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
});

test('API: отмена очереди, обработки и запрет отмены готового фильма', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const queued = await agent.post('/api/admin/media/youtube').send({
            url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            title: 'Очередь'
        });
        assert.equal(queued.status, 201);
        const queuedId = queued.body.item.id;
        const queuedDir = path.join(runtime.config.workDir, String(queuedId));
        fs.mkdirSync(queuedDir, { recursive: true });
        fs.writeFileSync(path.join(queuedDir, 'part.bin'), 'x');

        const cancelQueued = await agent.post(`/api/admin/media/${queuedId}/cancel`);
        assert.equal(cancelQueued.status, 200);
        assert.equal(cancelQueued.body.removed, true);
        assert.equal(runtime.db.prepare('SELECT 1 AS x FROM media WHERE id = ?').get(queuedId), undefined);
        assert.equal(fs.existsSync(queuedDir), false);

        const readyId = insertMedia(runtime.db, { title: 'Готовый' });
        const cancelReady = await agent.post(`/api/admin/media/${readyId}/cancel`);
        assert.equal(cancelReady.status, 409);
        assert.equal(cancelReady.body.error.code, 'MEDIA_NOT_CANCELLABLE');

        const processingId = insertMedia(runtime.db, { title: 'Обработка', status: 'processing' });
        const processingDir = path.join(runtime.config.workDir, String(processingId));
        fs.mkdirSync(processingDir, { recursive: true });
        const cancelProcessing = await agent.post(`/api/admin/media/${processingId}/cancel`);
        assert.equal(cancelProcessing.status, 202);
        assert.equal(cancelProcessing.body.cancelling, true);
        const row = runtime.db.prepare('SELECT status, cancel_requested FROM media WHERE id = ?').get(processingId);
        assert.equal(row.status, 'processing');
        assert.equal(row.cancel_requested, 1);

        const missing = await agent.post('/api/admin/media/99999/cancel');
        assert.equal(missing.status, 404);
    } finally {
        await runtime.cleanup();
    }
});

test('Воркер: отмена задачи очищает запись и файлы, очередь не берёт отменённые', async () => {
    const runtime = await makeRuntime();
    try {
        const logger = { log() {}, warn() {}, error() {} };
        const canceledId = insertMedia(runtime.db, {
            title: 'Отменённая',
            status: 'processing',
            source_type: 'youtube',
            playback_file: null
        });
        runtime.db.prepare('UPDATE media SET cancel_requested = 1 WHERE id = ?').run(canceledId);
        const workDir = path.join(runtime.config.workDir, String(canceledId));
        const mediaDir = path.join(runtime.config.mediaDir, String(canceledId));
        fs.mkdirSync(workDir, { recursive: true });
        fs.mkdirSync(mediaDir, { recursive: true });
        fs.writeFileSync(path.join(workDir, 'source.mp4'), 'part');
        fs.writeFileSync(path.join(mediaDir, 'playback.mp4'), 'part');

        const row = runtime.db.prepare('SELECT * FROM media WHERE id = ?').get(canceledId);
        const result = await processMediaJob(runtime.config, runtime.db, row, logger);
        assert.equal(result, 'cancelled');
        assert.equal(runtime.db.prepare('SELECT 1 AS x FROM media WHERE id = ?').get(canceledId), undefined);
        assert.equal(fs.existsSync(workDir), false);
        assert.equal(fs.existsSync(mediaDir), false);

        const queuedCanceled = insertMedia(runtime.db, { title: 'Отменена в очереди', status: 'queued' });
        runtime.db.prepare('UPDATE media SET cancel_requested = 1 WHERE id = ?').run(queuedCanceled);
        const queuedNormal = insertMedia(runtime.db, { title: 'Обычная очередь', status: 'queued' });
        const claimed = claimNext(runtime.db);
        assert.equal(claimed.id, queuedNormal);

        const startupId = insertMedia(runtime.db, { title: 'Отменена до старта', status: 'processing' });
        runtime.db.prepare('UPDATE media SET cancel_requested = 1 WHERE id = ?').run(startupId);
        const startupDir = path.join(runtime.config.workDir, String(startupId));
        fs.mkdirSync(startupDir, { recursive: true });
        cleanupStartupJobs(runtime.config, runtime.db, logger);
        assert.equal(runtime.db.prepare('SELECT 1 AS x FROM media WHERE id = ?').get(startupId), undefined);
        assert.equal(fs.existsSync(startupDir), false);
        assert.equal(fs.existsSync(workDir), false);
    } finally {
        await runtime.cleanup();
    }
});

test('Воркер: runProcess завершает процесс по AbortSignal', async () => {
    const controller = new AbortController();
    const started = Date.now();
    const promise = runProcess(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1000)'],
        { signal: controller.signal, timeoutMs: 10000 }
    );
    setTimeout(() => controller.abort(), 150);
    await assert.rejects(promise, (err) => err instanceof CancelledError);
    assert.ok(Date.now() - started < 5000);
});

test('API: завершённый сеанс скрывается из афиши и возвращается обратно', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);
        const mediaId = insertMedia(runtime.db, { title: 'Завершённый фильм', duration_sec: 120 });
        const completedId = insertScreening(runtime.db, mediaId, Date.now() - 60 * 60 * 1000, {
            status: 'completed'
        });
        const scheduledId = insertScreening(runtime.db, mediaId, Date.now() + 60 * 60 * 1000, {
            status: 'scheduled'
        });

        const before = await request(runtime.app).get('/api/public/schedule');
        assert.equal(before.body.items.some((i) => i.id === completedId), true);
        assert.equal(before.body.items.find((i) => i.id === completedId).hiddenFromPublic, false);

        const hide = await agent
            .patch(`/api/admin/screenings/${completedId}/visibility`)
            .send({ hidden: true });
        assert.equal(hide.status, 200);
        assert.equal(hide.body.item.hiddenFromPublic, true);

        const afterHide = await request(runtime.app).get('/api/public/schedule');
        assert.equal(afterHide.body.items.some((i) => i.id === completedId), false);

        const adminState = await agent.get('/api/admin/state');
        const hiddenInAdmin = adminState.body.screenings.find((s) => s.id === completedId);
        assert.equal(hiddenInAdmin.hiddenFromPublic, true);

        const show = await agent
            .patch(`/api/admin/screenings/${completedId}/visibility`)
            .send({ hidden: false });
        assert.equal(show.status, 200);
        assert.equal(show.body.item.hiddenFromPublic, false);
        const afterShow = await request(runtime.app).get('/api/public/schedule');
        assert.equal(afterShow.body.items.some((i) => i.id === completedId), true);

        const notCompleted = await agent
            .patch(`/api/admin/screenings/${scheduledId}/visibility`)
            .send({ hidden: true });
        assert.equal(notCompleted.status, 409);
        assert.equal(notCompleted.body.error.code, 'SCREENING_NOT_COMPLETED');

        const badBody = await agent.patch(`/api/admin/screenings/${completedId}/visibility`).send({});
        assert.equal(badBody.status, 400);
    } finally {
        await runtime.cleanup();
    }
});
