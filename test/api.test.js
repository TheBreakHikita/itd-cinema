const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime, insertMedia } = require('./helpers');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
}

test('API: админские маршруты закрыты без входа, вход и выход работают', async () => {
    const runtime = await makeRuntime();
    try {
        const anon = request(runtime.app);
        assert.equal((await anon.get('/api/admin/state')).status, 401);
        assert.equal((await anon.post('/api/admin/playback/pause')).status, 401);
        assert.equal((await anon.patch('/api/admin/settings').send({ chatEnabled: true })).status, 401);

        const bad = await anon.post('/api/admin/login').send({ username: 'admin', password: 'wrong-password' });
        assert.equal(bad.status, 401);
        assert.equal(bad.body.error.code, 'BAD_CREDENTIALS');

        const agent = request.agent(runtime.app);
        const loginRes = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(loginRes.status, 200);
        assert.match(String(loginRes.headers['set-cookie']), /itd_sid=/);
        assert.match(String(loginRes.headers['set-cookie']), /HttpOnly/i);

        const state = await agent.get('/api/admin/state');
        assert.equal(state.status, 200);
        assert.equal(state.body.media.length, 0);
        assert.equal(state.body.settings.siteTitle, 'ИТД Cinema');
        assert.equal(Array.isArray(state.body.chatMessages), true);

        const logout = await agent.post('/api/admin/logout');
        assert.equal(logout.status, 200);
        assert.equal((await agent.get('/api/admin/state')).status, 401);
    } finally {
        await runtime.cleanup();
    }
});

test('API: публичное состояние не раскрывает настройки модерации и содержит чат', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);
        const patch = await agent.patch('/api/admin/settings').send({
            chatEnabled: true,
            chatSlowModeSec: 3,
            bannedWords: 'плохое, слово',
            siteTitle: 'Наш кинотеатр'
        });
        assert.equal(patch.status, 200);
        assert.equal(patch.body.settings.chatEnabled, true);
        assert.deepEqual(patch.body.settings.bannedWords, ['плохое', 'слово']);

        const pub = await request(runtime.app).get('/api/public/state');
        assert.equal(pub.status, 200);
        assert.equal(pub.body.settings.siteTitle, 'Наш кинотеатр');
        assert.equal(pub.body.settings.chatEnabled, true);
        assert.equal(pub.body.settings.bannedWords, undefined);
        assert.equal(pub.body.chat.enabled, true);
        assert.equal(pub.body.chat.slowModeSec, 3);
        assert.equal(pub.body.playback.active, false);

        const badTz = await agent.patch('/api/admin/settings').send({ timezone: 'Mars/Olympus' });
        assert.equal(badTz.status, 400);
    } finally {
        await runtime.cleanup();
    }
});

test('API: управление показом и публичное состояние', async () => {
    const runtime = await makeRuntime();
    try {
        const mediaId = insertMedia(runtime.db, { title: 'Фильм для эфира', duration_sec: 200 });
        const agent = request.agent(runtime.app);
        await login(agent);

        const start = await agent.post('/api/admin/playback/start').send({ mediaId });
        assert.equal(start.status, 200);
        assert.equal(start.body.playback.active, true);
        assert.equal(start.body.playback.isPlaying, true);
        assert.equal(start.body.playback.media.title, 'Фильм для эфира');

        const pub = await request(runtime.app).get('/api/public/state');
        assert.equal(pub.body.playback.active, true);
        assert.equal(pub.body.playback.media.title, 'Фильм для эфира');

        const pause = await agent.post('/api/admin/playback/pause');
        assert.equal(pause.status, 200);
        assert.equal(pause.body.playback.isPlaying, false);

        const resume = await agent.post('/api/admin/playback/resume');
        assert.equal(resume.body.playback.isPlaying, true);

        const seek = await agent.post('/api/admin/playback/seek').send({ positionSec: 50 });
        assert.equal(seek.status, 200);
        assert.ok(seek.body.playback.positionSec >= 50);
        assert.ok(seek.body.playback.positionSec < 55);

        const end = await agent.post('/api/admin/playback/end');
        assert.equal(end.status, 200);
        assert.equal(end.body.playback.active, false);

        const seekIdle = await agent.post('/api/admin/playback/seek').send({ positionSec: 10 });
        assert.equal(seekIdle.status, 409);

        const badMedia = await agent.post('/api/admin/playback/start').send({ mediaId: 999 });
        assert.equal(badMedia.status, 404);
    } finally {
        await runtime.cleanup();
    }
});

test('API: расписание — валидация, часовой пояс, CRUD и запуск', async () => {
    const runtime = await makeRuntime();
    try {
        const mediaId = insertMedia(runtime.db, { title: 'Расписание', duration_sec: 120 });
        const agent = request.agent(runtime.app);
        await login(agent);

        const create = await agent.post('/api/admin/screenings').send({
            mediaId,
            startsAtLocal: '2026-12-20T18:00',
            autoStart: true,
            titleOverride: 'Вечерний показ'
        });
        assert.equal(create.status, 201);
        assert.equal(create.body.item.startsAt, Date.UTC(2026, 11, 20, 15, 0));
        assert.equal(create.body.item.title, 'Вечерний показ');
        assert.equal(create.body.item.status, 'scheduled');
        const id = create.body.item.id;

        const pub = await request(runtime.app).get('/api/public/schedule');
        assert.equal(pub.status, 200);
        assert.equal(pub.body.timezone, 'Europe/Moscow');
        assert.equal(pub.body.items.some((i) => i.id === id), true);

        const bad = await agent.post('/api/admin/screenings').send({ mediaId, startsAtLocal: '20.12.2026 18:00' });
        assert.equal(bad.status, 400);

        const patch = await agent.patch(`/api/admin/screenings/${id}`).send({ startsAtLocal: '2026-12-21T09:30', autoStart: false });
        assert.equal(patch.status, 200);
        assert.equal(patch.body.item.startsAt, Date.UTC(2026, 11, 21, 6, 30));
        assert.equal(patch.body.item.autoStart, false);

        const start = await agent.post(`/api/admin/screenings/${id}/start`);
        assert.equal(start.status, 200);
        assert.equal(start.body.playback.screeningId, id);
        assert.equal(start.body.item.status, 'playing');

        const pubAfter = await request(runtime.app).get('/api/public/schedule');
        assert.equal(pubAfter.body.items.find((i) => i.id === id).status, 'playing');

        const editPlaying = await agent.patch(`/api/admin/screenings/${id}`).send({ autoStart: true });
        assert.equal(editPlaying.status, 409);

        const delPlaying = await agent.delete(`/api/admin/screenings/${id}`);
        assert.equal(delPlaying.status, 409);

        await agent.post('/api/admin/playback/end');
        const del = await agent.delete(`/api/admin/screenings/${id}`);
        assert.equal(del.status, 200);
    } finally {
        await runtime.cleanup();
    }
});

test('API: валидация YouTube-ссылок, метаданных и смена пароля', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const badHost = await agent.post('/api/admin/media/youtube').send({ url: 'https://example.com/watch?v=abc' });
        assert.equal(badHost.status, 400);
        assert.equal(badHost.body.error.code, 'YOUTUBE_URL');

        const badUrl = await agent.post('/api/admin/media/youtube').send({ url: 'not a url' });
        assert.equal(badUrl.status, 400);

        const good = await agent.post('/api/admin/media/youtube').send({
            url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            genre: 'Клип'
        });
        assert.equal(good.status, 201);
        assert.equal(good.body.item.status, 'queued');
        assert.equal(good.body.item.sourceType, 'youtube');

        const uploadNoFile = await agent.post('/api/admin/media/upload');
        assert.equal(uploadNoFile.status, 400);

        const mediaId = insertMedia(runtime.db, { title: 'Старое название' });
        const patchEmpty = await agent.patch(`/api/admin/media/${mediaId}`).send({ title: '   ' });
        assert.equal(patchEmpty.status, 400);

        const patchOk = await agent.patch(`/api/admin/media/${mediaId}`).send({ title: 'Новое название', genre: 'Драма' });
        assert.equal(patchOk.status, 200);
        assert.equal(patchOk.body.item.title, 'Новое название');
        assert.equal(patchOk.body.item.genre, 'Драма');

        const wrongCurrent = await agent.post('/api/admin/password').send({
            currentPassword: 'wrong',
            newPassword: 'new-strong-password-456'
        });
        assert.equal(wrongCurrent.status, 400);

        const changed = await agent.post('/api/admin/password').send({
            currentPassword: ADMIN_PASSWORD,
            newPassword: 'new-strong-password-456'
        });
        assert.equal(changed.status, 200);

        // Текущая сессия остаётся активной.
        assert.equal((await agent.get('/api/admin/me')).status, 200);

        // Старый пароль больше не подходит, новый — подходит.
        const oldLogin = await request(runtime.app).post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(oldLogin.status, 401);
        const newLogin = await request(runtime.app).post('/api/admin/login').send({ username: 'admin', password: 'new-strong-password-456' });
        assert.equal(newLogin.status, 200);
    } finally {
        await runtime.cleanup();
    }
});

test('API: CSRF-проверка отклоняет чужой Origin', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);
        const res = await agent
            .post('/api/admin/playback/pause')
            .set('Origin', 'https://evil.example')
            .send({});
        assert.equal(res.status, 403);
        assert.equal(res.body.error.code, 'BAD_ORIGIN');
        const ok = await agent
            .post('/api/admin/playback/pause')
            .set('Origin', 'http://localhost:3000');
        assert.equal(ok.status, 409);
    } finally {
        await runtime.cleanup();
    }
});
