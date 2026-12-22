const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { ADMIN_PASSWORD, makeRuntime } = require('./helpers');
const { normalizeIp } = require('../src/ip');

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

function waitForDisconnect(socket, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Сокет не был отключён')), timeoutMs);
        socket.once('disconnect', (reason) => {
            clearTimeout(timer);
            resolve(reason);
        });
    });
}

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

function emitAck(socket, event, payload) {
    return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('IP: нормализация IPv4-mapped и IPv6', () => {
    assert.equal(normalizeIp('::ffff:203.0.113.5'), '203.0.113.5');
    assert.equal(normalizeIp('203.0.113.5:8080'), '203.0.113.5');
    assert.equal(normalizeIp('[2001:DB8::1]:443'), '2001:db8::1');
    assert.equal(normalizeIp(' 2001:DB8::1 '), '2001:db8::1');
});

test('Ограничения по IP: сроки, истечение, бан снимает мут', async () => {
    const runtime = await makeRuntime();
    try {
        const now = 1_800_000_000_000;
        const mute = runtime.restrictions.setMute(
            '198.51.100.10',
            { reason: 'Временный мут', durationMinutes: 1 },
            now
        );
        assert.equal(mute.expiresAt, now + 60_000);
        assert.equal(runtime.restrictions.getActiveMute('198.51.100.10', now + 59_000).reason, 'Временный мут');
        assert.equal(runtime.restrictions.getActiveMute('198.51.100.10', now + 60_000), null);
        assert.ok(runtime.restrictions.purgeExpired(now + 60_000) >= 1);
        assert.equal(runtime.restrictions.getActiveMute('198.51.100.10', now + 60_000), null);

        const forever = runtime.restrictions.setBan(
            '198.51.100.10',
            { reason: 'Навсегда', durationMinutes: null },
            now
        );
        assert.equal(forever.expiresAt, null);
        assert.equal(runtime.restrictions.getActiveMute('198.51.100.10', now), null);
        assert.equal(runtime.restrictions.getActiveBan('198.51.100.10', now + 10_000_000).reason, 'Навсегда');
        assert.throws(
            () => runtime.restrictions.setMute('198.51.100.10', { reason: 'x', durationMinutes: 5 }, now),
            (err) => err && err.code === 'IP_BANNED'
        );

        assert.equal(runtime.restrictions.clearBan('198.51.100.10'), true);
        assert.equal(runtime.restrictions.getActiveBan('198.51.100.10', now), null);
        const again = runtime.restrictions.setMute(
            '198.51.100.10',
            { reason: 'После разбана', durationMinutes: 5 },
            now
        );
        assert.equal(again.reason, 'После разбана');
    } finally {
        await runtime.cleanup();
    }
});

test('HTTP: мут и бан по IP, причины, сроки, разбан и обход для администратора', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        const loginRes = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(loginRes.status, 200);

        const invalidIp = await agent
            .post('/api/admin/restrictions/mute')
            .send({ ip: 'not-an-ip', reason: 'Причина', durationMinutes: 60 });
        assert.equal(invalidIp.status, 400);

        const noReason = await agent
            .post('/api/admin/restrictions/mute')
            .send({ ip: '203.0.113.7', reason: '   ', durationMinutes: 60 });
        assert.equal(noReason.status, 400);

        const badDuration = await agent
            .post('/api/admin/restrictions/ban')
            .send({ ip: '203.0.113.7', reason: 'Причина', durationMinutes: 0 });
        assert.equal(badDuration.status, 400);

        const muted = await agent.post('/api/admin/restrictions/mute').send({
            ip: '203.0.113.7',
            reason: 'Спам в чате',
            durationMinutes: 60
        });
        assert.equal(muted.status, 201);
        assert.equal(muted.body.restriction.reason, 'Спам в чате');
        assert.ok(muted.body.restriction.expiresAt > Date.now() + 55 * 60 * 1000);

        const state = await agent.get('/api/admin/state');
        assert.equal(state.status, 200);
        assert.equal(state.body.restrictions.mutes.some((m) => m.ip === '203.0.113.7'), true);
        assert.ok(state.body.adminIp);

        const mutedState = await request(runtime.app)
            .get('/api/public/state')
            .set('X-Forwarded-For', '203.0.113.7');
        assert.equal(mutedState.status, 200);
        assert.equal(mutedState.body.restriction.muted.reason, 'Спам в чате');
        assert.equal(mutedState.body.restriction.muted.expiresAt, muted.body.restriction.expiresAt);

        const otherState = await request(runtime.app)
            .get('/api/public/state')
            .set('X-Forwarded-For', '203.0.113.9');
        assert.equal(otherState.status, 200);
        assert.equal(otherState.body.restriction.muted, null);

        const scheduleForMuted = await request(runtime.app)
            .get('/api/public/schedule')
            .set('X-Forwarded-For', '203.0.113.7');
        assert.equal(scheduleForMuted.status, 200);

        const banned = await agent.post('/api/admin/restrictions/ban').send({
            ip: '203.0.113.8',
            reason: 'Оскорбления',
            durationMinutes: null
        });
        assert.equal(banned.status, 201);
        assert.equal(banned.body.restriction.expiresAt, null);

        const bannedState = await request(runtime.app)
            .get('/api/public/state')
            .set('X-Forwarded-For', '203.0.113.8');
        assert.equal(bannedState.status, 403);
        assert.equal(bannedState.body.error.code, 'IP_BANNED');
        assert.equal(bannedState.body.error.details.reason, 'Оскорбления');
        assert.equal(bannedState.body.error.details.expiresAt, null);

        const bannedSchedule = await request(runtime.app)
            .get('/api/public/schedule')
            .set('X-Forwarded-For', '203.0.113.8');
        assert.equal(bannedSchedule.status, 403);

        const bannedMedia = await request(runtime.app)
            .get('/media/1/playback.mp4')
            .set('X-Forwarded-For', '203.0.113.8');
        assert.equal(bannedMedia.status, 403);
        assert.equal(bannedMedia.body.error.code, 'IP_BANNED');

        // Администратор с валидной сессией не блокируется собственным баном.
        const adminBypass = await agent
            .get('/api/public/state')
            .set('X-Forwarded-For', '203.0.113.8');
        assert.equal(adminBypass.status, 200);

        const banClearsMute = await agent.post('/api/admin/restrictions/mute').send({
            ip: '203.0.113.8',
            reason: 'Не должно примениться',
            durationMinutes: 10
        });
        assert.equal(banClearsMute.status, 409);

        // Бан снимает ранее выданный мут этого же IP.
        const muteBeforeBan = await agent.post('/api/admin/restrictions/mute').send({
            ip: '203.0.113.10',
            reason: 'Мут перед баном',
            durationMinutes: 10
        });
        assert.equal(muteBeforeBan.status, 201);
        const banSame = await agent.post('/api/admin/restrictions/ban').send({
            ip: '203.0.113.10',
            reason: 'Бан вместо мута',
            durationMinutes: 30
        });
        assert.equal(banSame.status, 201);
        const afterBan = await agent.get('/api/admin/state');
        assert.equal(afterBan.body.restrictions.mutes.some((m) => m.ip === '203.0.113.10'), false);
        assert.equal(afterBan.body.restrictions.bans.some((b) => b.ip === '203.0.113.10'), true);

        const unban = await agent.post('/api/admin/restrictions/unban').send({ ip: '203.0.113.8' });
        assert.equal(unban.status, 200);
        assert.equal(unban.body.removed, true);
        const afterUnban = await request(runtime.app)
            .get('/api/public/state')
            .set('X-Forwarded-For', '203.0.113.8');
        assert.equal(afterUnban.status, 200);
        assert.equal(afterUnban.body.restriction.muted, null);

        const unmute = await agent.post('/api/admin/restrictions/unmute').send({ ip: '203.0.113.7' });
        assert.equal(unmute.status, 200);
        const afterUnmute = await request(runtime.app)
            .get('/api/public/state')
            .set('X-Forwarded-For', '203.0.113.7');
        assert.equal(afterUnmute.body.restriction.muted, null);
    } finally {
        await runtime.cleanup();
    }
});

test('Socket.IO: уведомление о муте, запрет чата, бан и разбан по IP', async () => {
    const runtime = await makeRuntime();
    const clients = [];
    const ip = '198.51.100.20';
    try {
        await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
        const { port } = runtime.server.address();
        const url = `http://127.0.0.1:${port}`;

        const loginRes = await request(runtime.app)
            .post('/api/admin/login')
            .send({ username: 'admin', password: ADMIN_PASSWORD });
        const cookie = String(loginRes.headers['set-cookie']).split(';')[0];

        const settingsRes = await request(runtime.app)
            .patch('/api/admin/settings')
            .set('Cookie', cookie)
            .send({ chatEnabled: true });
        assert.equal(settingsRes.status, 200);

        const viewer = await connectSocket(url, { extraHeaders: { 'X-Forwarded-For': ip } });
        clients.push(viewer);
        const join = await emitAck(viewer, 'user:join', { nickname: 'Зритель' });
        assert.equal(join.ok, true);
        assert.equal((await emitAck(viewer, 'chat:send', { text: 'До мута' })).ok, true);

        const muteEventPromise = waitForEvent(viewer, 'restriction:updated');
        const muteRes = await request(runtime.app)
            .post('/api/admin/restrictions/mute')
            .set('Cookie', cookie)
            .send({ ip, reason: 'Спам и флуд', durationMinutes: 60 });
        assert.equal(muteRes.status, 201);
        const muteEvent = await muteEventPromise;
        assert.equal(muteEvent.muted.reason, 'Спам и флуд');
        assert.ok(muteEvent.muted.expiresAt > Date.now());

        const blocked = await emitAck(viewer, 'chat:send', { text: 'Во время мута' });
        assert.equal(blocked.ok, false);
        assert.equal(blocked.code, 'MUTED');
        assert.match(blocked.error, /Спам и флуд/);
        assert.equal(blocked.restriction.muted.reason, 'Спам и флуд');

        const unmuteEventPromise = waitForEvent(viewer, 'restriction:updated');
        const unmuteRes = await request(runtime.app)
            .post('/api/admin/restrictions/unmute')
            .set('Cookie', cookie)
            .send({ ip });
        assert.equal(unmuteRes.status, 200);
        const unmuteEvent = await unmuteEventPromise;
        assert.equal(unmuteEvent.muted, null);
        await new Promise((r) => setTimeout(r, 1100));
        assert.equal((await emitAck(viewer, 'chat:send', { text: 'После размута' })).ok, true);

        const banEventPromise = waitForEvent(viewer, 'restriction:updated');
        const disconnectPromise = waitForDisconnect(viewer);
        const banRes = await request(runtime.app)
            .post('/api/admin/restrictions/ban')
            .set('Cookie', cookie)
            .send({ ip, reason: 'Оскорбления', durationMinutes: null });
        assert.equal(banRes.status, 201);
        const banEvent = await banEventPromise;
        assert.equal(banEvent.banned.reason, 'Оскорбления');
        assert.equal(banEvent.banned.expiresAt, null);
        await disconnectPromise;

        let connectError = null;
        try {
            const blockedSocket = await connectSocket(url, { extraHeaders: { 'X-Forwarded-For': ip } });
            clients.push(blockedSocket);
        } catch (err) {
            connectError = err;
        }
        assert.ok(connectError, 'Забаненный IP не должен подключаться к Socket.IO');
        assert.equal(connectError.data && connectError.data.code, 'IP_BANNED');
        assert.equal(connectError.data && connectError.data.reason, 'Оскорбления');

        const httpBlocked = await request(runtime.app)
            .get('/api/public/state')
            .set('X-Forwarded-For', ip);
        assert.equal(httpBlocked.status, 403);

        const unbanRes = await request(runtime.app)
            .post('/api/admin/restrictions/unban')
            .set('Cookie', cookie)
            .send({ ip });
        assert.equal(unbanRes.status, 200);

        const restored = await connectSocket(url, { extraHeaders: { 'X-Forwarded-For': ip } });
        clients.push(restored);
        assert.equal((await emitAck(restored, 'user:join', { nickname: 'Снова в зале' })).ok, true);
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
