const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { openDb } = require('../src/db');
const { createPlayback } = require('../src/playback');
const { updateSettings } = require('../src/settings');
const { ADMIN_PASSWORD, makeRuntime, insertMedia, insertScreening } = require('./helpers');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

function setupPlayback() {
    const db = openDb(':memory:');
    const playback = createPlayback(db);
    const movie1 = insertMedia(db, { title: 'Первый фильм', duration_sec: 100 });
    const movie2 = insertMedia(db, { title: 'Второй фильм', duration_sec: 50 });
    const intro = insertMedia(db, {
        title: 'Заставка',
        kind: 'intro',
        duration_sec: 10,
        playback_file: 'intro/playback.mp4'
    });
    updateSettings(db, { introMediaId: intro });
    return { db, playback, movie1, movie2, intro };
}

test('Видео перед показом: фаза вступления, переход к фильму и события', () => {
    const { db, playback, movie1, intro } = setupPlayback();
    let ended = 0;
    playback.on('ended', () => {
        ended += 1;
    });

    const snap = playback.start({ mediaId: movie1 }, 1000);
    assert.equal(snap.active, true);
    assert.equal(snap.phase, 'intro');
    assert.equal(snap.mediaId, movie1);
    assert.equal(snap.durationSec, 10);
    assert.equal(snap.media.streamUrl.includes(`/media/${intro}/playback.mp4`), true);
    assert.equal(snap.intro.id, intro);
    assert.equal(snap.intro.durationSec, 10);

    assert.equal(playback.getSnapshot(6000).positionSec, 5);
    assert.equal(playback.tick(10999), false);
    assert.equal(playback.getSnapshot(10999).phase, 'intro');

    assert.equal(playback.tick(11000), true);
    const feature = playback.getSnapshot(11000);
    assert.equal(feature.active, true);
    assert.equal(feature.phase, 'feature');
    assert.equal(feature.mediaId, movie1);
    assert.equal(feature.durationSec, 100);
    assert.equal(feature.positionSec, 0);
    assert.equal(feature.intro, null);
    assert.equal(feature.media.streamUrl.includes(`/media/${movie1}/playback.mp4`), true);
    assert.equal(ended, 0);

    playback.tick(111000);
    assert.equal(playback.getSnapshot(111000).active, false);
    assert.equal(ended, 1);
    db.close();
});

test('Видео перед показом: пауза, перемотка и замена во время показа без повтора', () => {
    const { db, playback, movie1, movie2 } = setupPlayback();
    playback.start({ mediaId: movie1 }, 1000);

    const paused = playback.pause(4000);
    assert.equal(paused.isPlaying, false);
    assert.equal(paused.phase, 'intro');
    assert.equal(playback.getSnapshot(20000).positionSec, 3);
    const resumed = playback.resume(20000);
    assert.equal(resumed.isPlaying, true);
    assert.equal(playback.getSnapshot(21000).positionSec, 4);

    // Замена фильма при активном показе — продолжение, без вступления.
    const replaced = playback.start({ mediaId: movie2 }, 22000);
    assert.equal(replaced.phase, 'feature');
    assert.equal(replaced.mediaId, movie2);

    playback.finish(23000);
    // Новый показ после простоя снова начинается со вступления.
    const fresh = playback.start({ mediaId: movie1 }, 30000);
    assert.equal(fresh.phase, 'intro');

    // Перемотка за конец вступления переключает на фильм.
    const skipped = playback.seek(999, 31000);
    assert.equal(skipped.phase, 'feature');
    assert.equal(skipped.positionSec, 0);
    db.close();
});

test('Видео перед показом: очередь продолжает показ без повтора, новый запуск — со вступлением', async () => {
    const runtime = await makeRuntime();
    try {
        const movie1 = insertMedia(runtime.db, { title: 'A', duration_sec: 100 });
        const movie2 = insertMedia(runtime.db, { title: 'B', duration_sec: 100 });
        const intro = insertMedia(runtime.db, {
            title: 'Заставка',
            kind: 'intro',
            duration_sec: 10,
            playback_file: 'intro/playback.mp4'
        });
        updateSettings(runtime.db, { introMediaId: intro });

        const anchor = insertScreening(runtime.db, movie1, Date.now() + 60 * 60 * 1000);
        const agent = request.agent(runtime.app);
        await login(agent);
        const queued = await agent.post('/api/admin/queue').send({ mediaId: movie2, afterScreeningId: anchor });
        assert.equal(queued.status, 201);
        const queuedId = queued.body.item.id;

        const now = Date.now();
        runtime.playback.start({ mediaId: movie1, screeningId: anchor }, now);
        assert.equal(runtime.playback.getSnapshot(now).phase, 'intro');
        runtime.playback.tick(now + 11000);
        assert.equal(runtime.playback.getSnapshot(now + 11000).phase, 'feature');

        runtime.playback.finish(now + 120000);
        let snap = runtime.playback.getSnapshot(now + 120000);
        assert.equal(snap.active, true);
        assert.equal(snap.screeningId, queuedId);
        assert.equal(snap.mediaId, movie2);
        assert.equal(snap.phase, 'feature');

        runtime.playback.finish(now + 240000);
        runtime.playback.start({ mediaId: movie1 }, now + 300000);
        snap = runtime.playback.getSnapshot(now + 300000);
        assert.equal(snap.phase, 'intro');
    } finally {
        await runtime.cleanup();
    }
});

test('Админка: загрузка вступления, выбор, свободное место и удаление', async () => {
    const runtime = await makeRuntime({ UPLOAD_CHUNK_BYTES: '4' });
    try {
        const movie = insertMedia(runtime.db, { title: 'Обычный фильм' });
        const agent = request.agent(runtime.app);
        await login(agent);

        const state = await agent.get('/api/admin/state');
        assert.equal(state.status, 200);
        assert.ok(state.body.storage && typeof state.body.storage.minFreeBytes === 'number');
        assert.ok('freeBytes' in state.body.storage);
        assert.deepEqual(state.body.intros, []);
        assert.equal(state.body.media.some((m) => m.id === movie), true);

        const init = await agent
            .post('/api/admin/media/upload/init')
            .send({ name: 'intro.mp4', size: 4, kind: 'intro', title: 'Заставка ИТД' });
        assert.equal(init.status, 201);
        const part = await agent
            .put(`/api/admin/media/upload/${init.body.uploadId}/chunk/0`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('abcd'));
        assert.equal(part.status, 200);
        const complete = await agent.post(`/api/admin/media/upload/${init.body.uploadId}/complete`);
        assert.equal(complete.status, 201);
        const introId = complete.body.item.id;
        assert.equal(complete.body.item.kind, 'intro');

        const notReady = await agent.patch('/api/admin/settings').send({ introMediaId: introId });
        assert.equal(notReady.status, 409);
        assert.equal(notReady.body.error.code, 'INTRO_NOT_READY');

        const wrongKind = await agent.patch('/api/admin/settings').send({ introMediaId: movie });
        assert.equal(wrongKind.status, 400);
        assert.equal(wrongKind.body.error.code, 'BAD_INTRO');

        runtime.db
            .prepare("UPDATE media SET status = 'ready', duration_sec = 15 WHERE id = ?")
            .run(introId);
        const selected = await agent.patch('/api/admin/settings').send({ introMediaId: introId });
        assert.equal(selected.status, 200);
        assert.equal(selected.body.settings.introMediaId, introId);

        const afterSelect = await agent.get('/api/admin/state');
        assert.equal(afterSelect.body.media.some((m) => m.id === introId), false);
        assert.equal(afterSelect.body.intros.some((m) => m.id === introId), true);
        assert.equal(afterSelect.body.settings.introMediaId, introId);

        const removed = await agent.delete(`/api/admin/media/${introId}`);
        assert.equal(removed.status, 200);
        const afterDelete = await agent.get('/api/admin/state');
        assert.equal(afterDelete.body.settings.introMediaId, null);
        assert.deepEqual(afterDelete.body.intros, []);
    } finally {
        await runtime.cleanup();
    }
});
