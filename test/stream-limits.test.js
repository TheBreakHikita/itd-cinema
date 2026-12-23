const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { updateSettings } = require('../src/settings');
const { ADMIN_PASSWORD, makeRuntime, insertMedia } = require('./helpers');

function connectSocket(url, options = {}) {
    return new Promise((resolve, reject) => {
        const socket = ioClient(url, {
            transports: ['websocket'],
            reconnection: false,
            forceNew: true,
            ...options
        });
        const timer = setTimeout(() => reject(new Error('Таймаут подключения socket.io')), 5000);
        socket.once('connect', () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.once('connect_error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

function acquire(socket) {
    return new Promise((resolve) => {
        socket.timeout(4000).emit('stream:acquire', {}, (err, res) => {
            if (err) resolve({ ok: false, code: 'TIMEOUT' });
            else resolve(res);
        });
    });
}

function waitForEvent(socket, event, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off(event, onEvent);
            reject(new Error(`Не дождались события ${event}`));
        }, timeoutMs);
        function onEvent(payload) {
            clearTimeout(timer);
            socket.off(event, onEvent);
            resolve(payload);
        }
        socket.on(event, onEvent);
    });
}

async function wait(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

test('Лимиты зрителей: IP, общий лимит, админ, освобождение и отзыв слота', async () => {
    const runtime = await makeRuntime();
    const clients = [];
    try {
        updateSettings(runtime.db, { viewerLimit: 0, ipViewerLimit: 2 });
        await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
        const { port } = runtime.server.address();
        const url = `http://127.0.0.1:${port}`;

        const loginRes = await request(runtime.app)
            .post('/api/admin/login')
            .send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(loginRes.status, 200);
        const cookie = String(loginRes.headers['set-cookie']).split(';')[0];

        const viewer1 = await connectSocket(url);
        const viewer2 = await connectSocket(url);
        const viewer3 = await connectSocket(url);
        const admin = await connectSocket(url, { extraHeaders: { Cookie: cookie } });
        clients.push(viewer1, viewer2, viewer3, admin);

        const first = await acquire(viewer1);
        assert.equal(first.ok, true);
        const second = await acquire(viewer2);
        assert.equal(second.ok, true);
        const third = await acquire(viewer3);
        assert.equal(third.ok, false);
        assert.equal(third.code, 'IP_LIMIT');
        assert.equal(third.ipViewerLimit, 2);

        const adminSlot = await acquire(admin);
        assert.equal(adminSlot.ok, true);

        const statusBlocked = await request(runtime.app).get('/api/public/stream/status');
        assert.equal(statusBlocked.status, 200);
        assert.equal(statusBlocked.body.allowed, false);
        assert.equal(statusBlocked.body.reason, 'IP_LIMIT');
        assert.equal(statusBlocked.body.viewers, 2);
        assert.equal(statusBlocked.body.ipViewers, 2);

        viewer1.disconnect();
        await wait(100);
        const freed = await acquire(viewer3);
        assert.equal(freed.ok, true);

        // Общий лимит и разные IP.
        updateSettings(runtime.db, { viewerLimit: 2, ipViewerLimit: 0 });
        viewer2.disconnect();
        viewer3.disconnect();
        await wait(100);
        const ipA = await connectSocket(url, { extraHeaders: { 'x-forwarded-for': '10.0.0.1' } });
        const ipB = await connectSocket(url, { extraHeaders: { 'x-forwarded-for': '10.0.0.2' } });
        const ipC = await connectSocket(url, { extraHeaders: { 'x-forwarded-for': '10.0.0.3' } });
        clients.push(ipA, ipB, ipC);
        assert.equal((await acquire(ipA)).ok, true);
        assert.equal((await acquire(ipB)).ok, true);
        const blocked = await acquire(ipC);
        assert.equal(blocked.ok, false);
        assert.equal(blocked.code, 'VIEWER_LIMIT');
        assert.equal(blocked.viewerLimit, 2);

        // Снижение лимита отзывает лишний слот.
        const agent = request.agent(runtime.app);
        await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
        const revokedPromise = waitForEvent(ipB, 'stream:revoked');
        const patch = await agent.patch('/api/admin/settings').send({ viewerLimit: 1, ipViewerLimit: 1 });
        assert.equal(patch.status, 200);
        const revoked = await revokedPromise;
        assert.equal(revoked.socketId, ipB.id);
        assert.equal(revoked.reason, 'VIEWER_LIMIT');

        const queuePage = await request(runtime.app).get('/queue');
        assert.equal(queuePage.status, 200);
        assert.match(queuePage.text, /Очередь в зал/);

        const health = await request(runtime.app).get('/healthz');
        assert.match(String(health.headers['content-security-policy']), /img-src [^;]*blob:/);
    } finally {
        for (const client of clients) {
            try {
                client.disconnect();
            } catch {
                // ignore
            }
        }
        await runtime.cleanup();
    }
});

test('Афиша: публичный статус показа показывает, идёт ли показ', async () => {
    const runtime = await makeRuntime();
    try {
        const movie = insertMedia(runtime.db, { title: 'Фильм', duration_sec: 100 });
        const agent = request.agent(runtime.app);
        await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });

        const before = await request(runtime.app).get('/api/public/schedule');
        assert.equal(before.status, 200);
        assert.equal(before.body.playbackActive, false);

        const started = await agent.post('/api/admin/playback/start').send({ mediaId: movie });
        assert.equal(started.status, 200);
        const during = await request(runtime.app).get('/api/public/schedule');
        assert.equal(during.body.playbackActive, true);

        await agent.post('/api/admin/playback/end');
        const after = await request(runtime.app).get('/api/public/schedule');
        assert.equal(after.body.playbackActive, false);
    } finally {
        await runtime.cleanup();
    }
});
