const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { ADMIN_PASSWORD, makeRuntime, insertMedia } = require('./helpers');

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
    return new Promise((resolve) => {
        socket.emit(event, payload, resolve);
    });
}

test('Socket.IO: присутствие, чат, модерация, роли и синхронизация показа', async () => {
    const runtime = await makeRuntime();
    const clients = [];
    try {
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
        const admin = await connectSocket(url, { extraHeaders: { Cookie: cookie } });
        clients.push(viewer1, viewer2, admin);

        // Синхронизация часов
        const clock = await new Promise((resolve) => viewer1.emit('clock:sync', resolve));
        assert.ok(Math.abs(clock.serverTime - Date.now()) < 2000);

        // Вход зрителя
        const badJoin = await emitAck(viewer1, 'user:join', { nickname: '   ' });
        assert.equal(badJoin.ok, false);

        const badSymbols = await emitAck(viewer1, 'user:join', { nickname: 'Аня!' });
        assert.equal(badSymbols.ok, false);
        assert.match(badSymbols.error, /кириллицу, латиницу и цифры/);

        const badSpace = await emitAck(viewer1, 'user:join', { nickname: 'Аня Борис' });
        assert.equal(badSpace.ok, false);

        const adminUsersPromise = waitForEvent(admin, 'admin:users');
        const join1 = await emitAck(viewer1, 'user:join', { nickname: 'Аня' });
        assert.deepEqual(join1, { ok: true, nickname: 'Аня' });
        const usersAfterJoin = await adminUsersPromise;
        assert.equal(usersAfterJoin.length, 1);
        assert.equal(usersAfterJoin[0].nickname, 'Аня');

        // Зритель не должен получать админский список пользователей
        let viewerLeak = false;
        viewer2.on('admin:users', () => {
            viewerLeak = true;
        });
        const adminUsersAfterSecond = waitForEvent(admin, 'admin:users');
        const join2 = await emitAck(viewer2, 'user:join', { nickname: 'Борис' });
        assert.equal(join2.ok, true);
        const users2 = await adminUsersAfterSecond;
        assert.equal(users2.length, 2);
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(viewerLeak, false);

        // Чат по умолчанию выключен
        const disabled = await emitAck(viewer1, 'chat:send', { text: 'Привет' });
        assert.equal(disabled.ok, false);
        assert.match(disabled.error, /отключён/);

        // Админ включает чат, задаёт фильтр и медленный режим
        const chatStatusPromise = waitForEvent(viewer1, 'chat:status');
        const settingsRes = await request(runtime.app)
            .patch('/api/admin/settings')
            .set('Cookie', cookie)
            .send({ chatEnabled: true, chatSlowModeSec: 1, bannedWords: ['плохое'] });
        assert.equal(settingsRes.status, 200);
        const chatStatus = await chatStatusPromise;
        assert.equal(chatStatus.enabled, true);

        // Маскирование запрещённого слова и рассылка всем
        const messagePromise = waitForEvent(viewer2, 'chat:message');
        const sent = await emitAck(viewer1, 'chat:send', { text: 'Это плохое слово' });
        assert.equal(sent.ok, true);
        assert.equal(sent.message.text, 'Это *** слово');
        const received = await messagePromise;
        assert.equal(received.id, sent.message.id);
        assert.equal(received.nickname, 'Аня');
        assert.equal(received.text, 'Это *** слово');

        // Медленный режим
        const tooFast = await emitAck(viewer1, 'chat:send', { text: 'Ещё сообщение' });
        assert.equal(tooFast.ok, false);
        assert.match(tooFast.error, /Слишком часто/);

        await new Promise((r) => setTimeout(r, 1150));
        const secondMessagePromise = waitForEvent(viewer2, 'chat:message');
        const second = await emitAck(viewer1, 'chat:send', { text: 'Второе сообщение' });
        assert.equal(second.ok, true);
        const secondReceived = await secondMessagePromise;
        assert.equal(secondReceived.text, 'Второе сообщение');

        const pub = await request(runtime.app).get('/api/public/state');
        assert.equal(pub.body.chat.messages.length, 2);

        // Удаление сообщения и очистка
        const deletedPromise = waitForEvent(viewer2, 'chat:deleted');
        const delRes = await request(runtime.app)
            .delete(`/api/admin/chat/messages/${sent.message.id}`)
            .set('Cookie', cookie);
        assert.equal(delRes.status, 200);
        assert.deepEqual(await deletedPromise, { id: sent.message.id });

        const clearedPromise = waitForEvent(viewer2, 'chat:cleared');
        const clearRes = await request(runtime.app).post('/api/admin/chat/clear').set('Cookie', cookie);
        assert.equal(clearRes.status, 200);
        await clearedPromise;
        const pubAfterClear = await request(runtime.app).get('/api/public/state');
        assert.equal(pubAfterClear.body.chat.messages.length, 0);

        // Запуск показа админом приходит обоим зрителям
        const mediaId = insertMedia(runtime.db, { title: 'Синхронный фильм', duration_sec: 300 });
        const state1Promise = waitForEvent(viewer1, 'playback:state');
        const state2Promise = waitForEvent(viewer2, 'playback:state');
        const startRes = await request(runtime.app)
            .post('/api/admin/playback/start')
            .set('Cookie', cookie)
            .send({ mediaId });
        assert.equal(startRes.status, 200);
        const [s1, s2] = await Promise.all([state1Promise, state2Promise]);
        for (const state of [s1, s2]) {
            assert.equal(state.active, true);
            assert.equal(state.mediaId, mediaId);
            assert.equal(state.isPlaying, true);
            assert.equal(state.media.title, 'Синхронный фильм');
        }

        // Неавторизованный сокет не может управлять показом (отдельного события нет),
        // а админские данные ему не приходят.
        const anon = await connectSocket(url);
        clients.push(anon);
        let anonGotAdminEvent = false;
        anon.on('admin:refresh', () => {
            anonGotAdminEvent = true;
        });
        const pausedStatePromise = waitForEvent(viewer1, 'playback:state');
        const pauseRes = await request(runtime.app)
            .post('/api/admin/playback/pause')
            .set('Cookie', cookie);
        assert.equal(pauseRes.status, 200);
        const pausedState = await pausedStatePromise;
        assert.equal(pausedState.isPlaying, false);
        await new Promise((r) => setTimeout(r, 150));
        assert.equal(anonGotAdminEvent, false);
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
