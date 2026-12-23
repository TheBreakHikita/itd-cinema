const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { ADMIN_PASSWORD, makeRuntime, insertMedia } = require('./helpers');

const TINY_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n3sAAAAASUVORK5CYII=',
    'base64'
);

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

function imagePath(runtime, relativeFile) {
    return path.join(runtime.config.mediaDir, relativeFile);
}

async function createScreening(agent, mediaId, startsAtLocal = '2030-06-01T12:00') {
    const res = await agent.post('/api/admin/screenings').send({ mediaId, startsAtLocal, autoStart: false });
    assert.equal(res.status, 201);
    return res.body.item;
}

function connectSocket(url) {
    return new Promise((resolve, reject) => {
        const socket = ioClient(url, {
            transports: ['websocket'],
            reconnection: false,
            forceNew: true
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

test('Афиша: анонс без фильма, своя картинка, замена и удаление файла', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const created = await agent
            .post('/api/admin/afisha-posters')
            .field('title', 'Премьера в пятницу')
            .field('description', 'Скоро в зале')
            .attach('image', TINY_PNG, { filename: 'poster.png', contentType: 'image/png' });
        assert.equal(created.status, 201);
        const item = created.body.item;
        assert.equal(item.title, 'Премьера в пятницу');
        assert.equal(item.description, 'Скоро в зале');
        assert.ok(item.imageUrl.includes('/media/afisha/posters/'));
        const firstFile = imagePath(runtime, item.imageFile);
        assert.equal(fs.existsSync(firstFile), true);

        const publicSchedule = await request(runtime.app).get('/api/public/schedule');
        assert.equal(publicSchedule.status, 200);
        assert.equal(publicSchedule.body.posters.length, 1);
        assert.equal(publicSchedule.body.posters[0].id, item.id);
        assert.equal(publicSchedule.body.items.length, 0);

        const updated = await agent
            .patch(`/api/admin/afisha-posters/${item.id}`)
            .field('title', 'Премьера перенесена')
            .attach('image', TINY_PNG, { filename: 'new.png', contentType: 'image/png' });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.item.title, 'Премьера перенесена');
        assert.notEqual(updated.body.item.imageFile, item.imageFile);
        assert.equal(fs.existsSync(firstFile), false);
        assert.equal(fs.existsSync(imagePath(runtime, updated.body.item.imageFile)), true);

        const badType = await agent
            .post('/api/admin/afisha-posters')
            .field('title', 'Плохая картинка')
            .attach('image', Buffer.from('not an image'), { filename: 'bad.png', contentType: 'image/png' });
        assert.equal(badType.status, 400);
        assert.equal(badType.body.error.code, 'BAD_IMAGE_TYPE');

        const noImage = await agent.post('/api/admin/afisha-posters').field('title', 'Без картинки');
        assert.equal(noImage.status, 400);
        assert.equal(noImage.body.error.code, 'NO_IMAGE');

        const removed = await agent.delete(`/api/admin/afisha-posters/${item.id}`);
        assert.equal(removed.status, 200);
        assert.equal(fs.existsSync(imagePath(runtime, updated.body.item.imageFile)), false);
        const afterDelete = await request(runtime.app).get('/api/public/schedule');
        assert.equal(afterDelete.body.posters.length, 0);
    } finally {
        await runtime.cleanup();
    }
});

test('Афиша: свой постер сеанса удаляется при удалении, скрытии и удалении фильма', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const media1 = insertMedia(runtime.db, { title: 'Фильм один', poster_file: 'poster.jpg' });
        const screening1 = await createScreening(agent, media1);
        const uploaded1 = await agent
            .post(`/api/admin/screenings/${screening1.id}/poster`)
            .attach('image', TINY_PNG, { filename: 'custom.png', contentType: 'image/png' });
        assert.equal(uploaded1.status, 200);
        assert.equal(uploaded1.body.item.hasCustomPoster, true);
        assert.ok(uploaded1.body.item.posterUrl.includes('/media/afisha/screenings/'));
        const file1 = runtime.db.prepare('SELECT custom_poster_file FROM screenings WHERE id = ?').get(screening1.id)
            .custom_poster_file;
        assert.equal(fs.existsSync(imagePath(runtime, file1)), true);

        const publicWithCustom = await request(runtime.app).get('/api/public/schedule');
        assert.equal(publicWithCustom.body.items[0].posterUrl, uploaded1.body.item.posterUrl);

        const deletedScreening = await agent.delete(`/api/admin/screenings/${screening1.id}`);
        assert.equal(deletedScreening.status, 200);
        assert.equal(fs.existsSync(imagePath(runtime, file1)), false);

        const media2 = insertMedia(runtime.db, { title: 'Фильм два', poster_file: 'poster.jpg' });
        const screening2 = await createScreening(agent, media2, '2030-06-02T12:00');
        const uploaded2 = await agent
            .post(`/api/admin/screenings/${screening2.id}/poster`)
            .attach('image', TINY_PNG, { filename: 'custom2.png', contentType: 'image/png' });
        assert.equal(uploaded2.status, 200);
        const file2 = runtime.db.prepare('SELECT custom_poster_file FROM screenings WHERE id = ?').get(screening2.id)
            .custom_poster_file;
        runtime.db.prepare("UPDATE screenings SET status = 'completed' WHERE id = ?").run(screening2.id);

        const hidden = await agent.patch(`/api/admin/screenings/${screening2.id}/visibility`).send({ hidden: true });
        assert.equal(hidden.status, 200);
        assert.equal(hidden.body.item.hasCustomPoster, false);
        assert.equal(fs.existsSync(imagePath(runtime, file2)), false);
        const afterHide = await request(runtime.app).get('/api/public/schedule');
        assert.equal(afterHide.body.items.some((item) => item.id === screening2.id), false);

        const restored = await agent.patch(`/api/admin/screenings/${screening2.id}/visibility`).send({ hidden: false });
        assert.equal(restored.status, 200);
        assert.equal(restored.body.item.hasCustomPoster, false);
        assert.ok(restored.body.item.posterUrl.includes(`/media/${media2}/poster.jpg`));

        const uploaded3 = await agent
            .post(`/api/admin/screenings/${screening2.id}/poster`)
            .attach('image', TINY_PNG, { filename: 'custom3.png', contentType: 'image/png' });
        assert.equal(uploaded3.status, 200);
        const file3 = runtime.db.prepare('SELECT custom_poster_file FROM screenings WHERE id = ?').get(screening2.id)
            .custom_poster_file;
        const removedPoster = await agent.delete(`/api/admin/screenings/${screening2.id}/poster`);
        assert.equal(removedPoster.status, 200);
        assert.equal(removedPoster.body.item.hasCustomPoster, false);
        assert.equal(fs.existsSync(imagePath(runtime, file3)), false);

        const media3 = insertMedia(runtime.db, { title: 'Фильм три', poster_file: null });
        const screening3 = await createScreening(agent, media3, '2030-06-03T12:00');
        const uploaded4 = await agent
            .post(`/api/admin/screenings/${screening3.id}/poster`)
            .attach('image', TINY_PNG, { filename: 'custom4.png', contentType: 'image/png' });
        assert.equal(uploaded4.status, 200);
        const file4 = runtime.db.prepare('SELECT custom_poster_file FROM screenings WHERE id = ?').get(screening3.id)
            .custom_poster_file;
        const deletedMedia = await agent.delete(`/api/admin/media/${media3}`);
        assert.equal(deletedMedia.status, 200);
        assert.equal(fs.existsSync(imagePath(runtime, file4)), false);
    } finally {
        await runtime.cleanup();
    }
});

test('Чат: смайлик перед ником сохраняется в сообщении, истории и админке', async () => {
    const runtime = await makeRuntime();
    const sockets = [];
    try {
        const agent = request.agent(runtime.app);
        await login(agent);
        const settings = await agent.patch('/api/admin/settings').send({ chatEnabled: true, chatSlowModeSec: 0 });
        assert.equal(settings.status, 200);

        await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
        const { port } = runtime.server.address();
        const url = `http://127.0.0.1:${port}`;

        const viewer1 = await connectSocket(url);
        const viewer2 = await connectSocket(url);
        sockets.push(viewer1, viewer2);

        const badEmoji = await emitAck(viewer1, 'user:join', { nickname: 'Ошибка', emoji: 'not-an-emoji' });
        assert.equal(badEmoji.ok, false);
        assert.match(badEmoji.error, /смайлик/i);

        const join1 = await emitAck(viewer1, 'user:join', { nickname: 'Аня', emoji: '🍿' });
        assert.deepEqual(join1, { ok: true, nickname: 'Аня', emoji: '🍿' });

        const sent = await emitAck(viewer1, 'chat:send', { text: 'Привет всем' });
        assert.equal(sent.ok, true);
        assert.equal(sent.message.emoji, '🍿');

        const join2 = await emitAck(viewer2, 'user:join', { nickname: 'Борис' });
        assert.deepEqual(join2, { ok: true, nickname: 'Борис' });
        const sent2 = await emitAck(viewer2, 'chat:send', { text: 'Без смайлика' });
        assert.equal(sent2.ok, true);
        assert.equal(sent2.message.emoji, null);

        const state = await request(runtime.app).get('/api/public/state');
        const historyMessage = state.body.chat.messages.find((message) => message.id === sent.message.id);
        assert.equal(historyMessage.emoji, '🍿');
        const noEmojiMessage = state.body.chat.messages.find((message) => message.id === sent2.message.id);
        assert.equal(noEmojiMessage.emoji, null);

        const adminMessages = await agent.get('/api/admin/chat/messages');
        assert.equal(adminMessages.status, 200);
        const adminMessage = adminMessages.body.messages.find((message) => message.id === sent.message.id);
        assert.equal(adminMessage.emoji, '🍿');
    } finally {
        for (const socket of sockets) socket.disconnect();
        await runtime.cleanup();
    }
});
