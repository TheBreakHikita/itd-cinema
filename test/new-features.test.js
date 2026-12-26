const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { openDb } = require('../src/db');
const { createPlayback, shuffleArray } = require('../src/playback');
const { updateSettings, getSettings } = require('../src/settings');
const { attachAd } = require('../src/ads');
const { isValidEmoji } = require('../src/emojis');
const { adPatchSchema, registerSchema } = require('../src/util/validation');
const {
    containsLink,
    containsDangerousChars,
    antiSpamViolation,
    checkChatFilters,
    addChatMessage,
    listChatMessages
} = require('../src/chat');
const { recordVisitor, listVisitors, deleteVisitor, clearVisitors } = require('../src/visitors');
const { ADMIN_PASSWORD, makeRuntime, insertMedia, insertScreening } = require('./helpers');

function localInput(ms) {
    const date = new Date(ms);
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

test('Эмодзи: 🛩️, составные и тона кожи принимаются, обычный текст — нет', () => {
    for (const emoji of ['🛩️', '🛩', '🏳️‍🌈', '👨‍👩‍👧‍👦', '1️⃣', '👍🏽', '😀']) {
        assert.equal(isValidEmoji(emoji), true, `должен приниматься ${emoji}`);
    }
    for (const value of ['', 'hello', '😀abc', '123', '😀 😀', '<script>']) {
        assert.equal(isValidEmoji(value), false, `не должен приниматься ${value}`);
    }
    assert.equal(adPatchSchema.safeParse({ emoji: '🛩️' }).success, true);
    assert.equal(adPatchSchema.safeParse({ emoji: '🏳️‍🌈' }).success, true);
    assert.equal(adPatchSchema.safeParse({ emoji: 'просто текст' }).success, false);
    assert.equal(registerSchema.safeParse({ nickname: 'Аня', emoji: '🛩️' }).success, true);
});

test('Ник гостя: только кириллица, латиница и цифры', () => {
    for (const nickname of ['Аня', 'Ivan', 'Гость123', 'ЁжикЁ', 'User2026', 'Я123abc']) {
        const parsed = registerSchema.safeParse({ nickname });
        assert.equal(parsed.success, true, `должен приниматься ник ${nickname}`);
    }
    for (const nickname of ['Аня!', 'Аня Борис', '😀', '', '   ', 'Аня-Борис', 'Аня_Борис', 'a'.repeat(33), 'Аня\tБорис']) {
        const parsed = registerSchema.safeParse({ nickname });
        assert.equal(parsed.success, false, `не должен приниматься ник ${JSON.stringify(nickname)}`);
    }
    const withSpaces = registerSchema.safeParse({ nickname: '  Аня  ' });
    assert.equal(withSpaces.success, true);
    assert.equal(withSpaces.data.nickname, 'Аня');
});

test('Афиша: запись без фильма создаётся, видна публично, не запускается и потом превращается в сеанс', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const noTitle = await agent.post('/api/admin/screenings').send({
            mediaId: null,
            titleOverride: '',
            startsAtLocal: null
        });
        assert.equal(noTitle.status, 400);

        const created = await agent.post('/api/admin/screenings').send({
            mediaId: null,
            titleOverride: 'Скоро в кино',
            descriptionOverride: 'Анонс будущего фильма',
            genreOverride: 'Фантастика',
            startsAtLocal: null,
            autoStart: true
        });
        assert.equal(created.status, 201);
        const item = created.body.item;
        assert.equal(item.mediaId, null);
        assert.equal(item.autoStart, false);
        assert.equal(item.title, 'Скоро в кино');
        assert.equal(item.description, 'Анонс будущего фильма');

        let schedule = await request(runtime.app).get('/api/public/schedule');
        assert.equal(schedule.status, 200);
        assert.ok(schedule.body.announcements.some((entry) => entry.id === item.id));
        assert.ok(!schedule.body.items.some((entry) => entry.id === item.id));
        assert.equal(schedule.body.nextScreening, null);

        // Даже если у записи без фильма наступило время, она не запускается.
        const past = await agent.patch(`/api/admin/screenings/${item.id}`).send({
            startsAtLocal: localInput(Date.now() - 60 * 60 * 1000)
        });
        assert.equal(past.status, 200);
        runtime.scheduler.check();
        assert.equal(runtime.playback.getSnapshot().active, false);

        const start = await agent.post(`/api/admin/screenings/${item.id}/start`);
        assert.equal(start.status, 409);

        const mediaId = insertMedia(runtime.db, { title: 'Готовый фильм', duration_sec: 100 });
        const future = Date.now() + 2 * 60 * 60 * 1000;
        const attached = await agent.patch(`/api/admin/screenings/${item.id}`).send({
            mediaId,
            startsAtLocal: localInput(future),
            autoStart: true
        });
        assert.equal(attached.status, 200);
        assert.equal(attached.body.item.mediaId, mediaId);
        assert.equal(attached.body.item.autoStart, true);

        schedule = await request(runtime.app).get('/api/public/schedule');
        assert.ok(schedule.body.items.some((entry) => entry.id === item.id));
        assert.ok(!schedule.body.announcements.some((entry) => entry.id === item.id));
        assert.equal(schedule.body.nextScreening.id, item.id);

        const state = await request(runtime.app).get('/api/public/state');
        assert.equal(state.body.nextScreening.id, item.id);
        const next = await request(runtime.app).get('/api/public/next-screening');
        assert.equal(next.body.nextScreening.id, item.id);

        // Открепление фильма снова превращает запись в анонс.
        const detached = await agent.patch(`/api/admin/screenings/${item.id}`).send({ mediaId: null });
        assert.equal(detached.status, 200);
        assert.equal(detached.body.item.mediaId, null);
        assert.equal(detached.body.item.autoStart, false);
    } finally {
        await runtime.cleanup();
    }
});

test('Playback: несколько заставок, перемешивание и «раз в сутки» независимо для блоков', () => {
    const db = openDb(':memory:');
    const playback = createPlayback(db);
    const movie = insertMedia(db, { title: 'Фильм', duration_sec: 100 });
    const ad1 = insertMedia(db, { title: 'Реклама 1', kind: 'intro', duration_sec: 10 });
    const ad2 = insertMedia(db, { title: 'Реклама 2', kind: 'intro', duration_sec: 10 });
    const intro1 = insertMedia(db, { title: 'Заставка 1', kind: 'intro', duration_sec: 10 });
    const intro2 = insertMedia(db, { title: 'Заставка 2', kind: 'intro', duration_sec: 10 });
    attachAd(db, ad1, { enabled: true });
    attachAd(db, ad2, { enabled: true });
    updateSettings(db, {
        introMediaIds: [intro1, intro2],
        shuffleAds: true,
        shuffleIntros: true
    });

    const originalRandom = Math.random;
    Math.random = () => 0;
    try {
        const first = playback.start({ mediaId: movie }, 1000);
        assert.equal(first.phase, 'ad');
        assert.equal(first.ad.id, ad2, 'реклама перемешана');
        assert.equal(first.ad.total, 2);
        assert.equal(first.next.phase, 'ad');
        assert.equal(first.next.mediaId, ad1);
        assert.equal(first.next.streamUrl.includes(`/media/${ad1}/playback.mp4`), true);

        const second = playback.tick(11000);
        assert.equal(second, true);
        const snap2 = playback.getSnapshot(11000);
        assert.equal(snap2.phase, 'ad');
        assert.equal(snap2.ad.id, ad1);
        assert.equal(snap2.next.phase, 'intro');
        assert.equal(snap2.next.mediaId, intro2, 'заставки перемешаны');

        playback.tick(21000);
        const snap3 = playback.getSnapshot(21000);
        assert.equal(snap3.phase, 'intro');
        assert.equal(snap3.intro.id, intro2);
        assert.equal(snap3.intro.total, 2);
        assert.equal(snap3.intro.position, 1);
        assert.equal(snap3.next.phase, 'intro');
        assert.equal(snap3.next.mediaId, intro1);

        playback.tick(31000);
        const snap4 = playback.getSnapshot(31000);
        assert.equal(snap4.phase, 'intro');
        assert.equal(snap4.intro.id, intro1);
        assert.equal(snap4.intro.position, 2);
        assert.equal(snap4.next.phase, 'feature');
        assert.equal(snap4.next.mediaId, movie);

        playback.tick(41000);
        const feature = playback.getSnapshot(41000);
        assert.equal(feature.phase, 'feature');
        assert.equal(feature.next, null);
        playback.finish(42000);

        // В тот же календарный день оба блока уже показаны — остаётся сразу фильм.
        updateSettings(db, { adsOncePerDay: true, introsOncePerDay: true });
        const sameDay = playback.start({ mediaId: movie }, 50000);
        assert.equal(sameDay.phase, 'feature');
        assert.equal(sameDay.mediaId, movie);
        playback.finish(60000);

        // На следующий календарный день блоки снова доступны.
        const nextDay = 24 * 60 * 60 * 1000 + 1000;
        const nextDaySnap = playback.start({ mediaId: movie }, nextDay);
        assert.equal(nextDaySnap.phase, 'ad');
        playback.finish(nextDay + 1000);
    } finally {
        Math.random = originalRandom;
        db.close();
    }
});

test('Playback: «раз в сутки» для рекламы не скрывает заставки, и наоборот', () => {
    const db = openDb(':memory:');
    const playback = createPlayback(db);
    const movie = insertMedia(db, { title: 'Фильм', duration_sec: 100 });
    const ad = insertMedia(db, { title: 'Реклама', kind: 'intro', duration_sec: 10 });
    const intro = insertMedia(db, { title: 'Заставка', kind: 'intro', duration_sec: 10 });
    attachAd(db, ad, { enabled: true });
    updateSettings(db, {
        introMediaIds: [intro],
        adsOncePerDay: true,
        introsOncePerDay: true
    });
    const first = playback.start({ mediaId: movie }, 1000);
    assert.equal(first.phase, 'ad');
    playback.finish(2000);

    // Реклама уже была сегодня, заставка — ещё нет: показываем только заставку.
    const second = playback.start({ mediaId: movie }, 3000);
    assert.equal(second.phase, 'intro');
    assert.equal(second.intro.id, intro);
    playback.finish(4000);

    // Оба блока уже были сегодня.
    const third = playback.start({ mediaId: movie }, 5000);
    assert.equal(third.phase, 'feature');
    db.close();
});

test('Чат: фильтры ссылок, Zalgo, слов и антиспама', () => {
    assert.equal(containsLink('Смотри https://example.com/video'), true);
    assert.equal(containsLink('заходи на t.me/channel'), true);
    assert.equal(containsLink('просто текст, т.д. и т.п.'), false);
    assert.equal(containsDangerousChars('Привет\u0301\u0301\u0301'), true);
    assert.equal(containsDangerousChars('Обычный текст 😀👍🏽'), false);
    assert.equal(antiSpamViolation('а'.repeat(12)), 'Слишком много одинаковых символов подряд');
    assert.equal(antiSpamViolation('ЭТО ОЧЕНЬ ГРОМКОЕ СООБЩЕНИЕ'), 'Слишком много заглавных букв');
    assert.equal(antiSpamViolation('x'.repeat(301)), 'Слишком длинное сообщение');
    assert.equal(
        antiSpamViolation('привет', { previousText: 'Привет', previousAt: 1000, now: 2000 }),
        'Не отправляйте одно и то же сообщение повторно'
    );

    const settings = {
        chatBlockLinks: true,
        chatBlockZalgo: true,
        chatBlockBannedWords: false,
        chatAntiSpam: true,
        bannedWords: ['спойлер']
    };
    assert.equal(checkChatFilters('https://example.com', settings).code, 'CHAT_LINK_BLOCKED');
    assert.equal(checkChatFilters('Привет\u0301\u0301', settings).code, 'CHAT_BAD_SYMBOLS');
    assert.equal(checkChatFilters('тут спойлер', settings), null);
    assert.equal(
        checkChatFilters('тут спойлер', { ...settings, chatBlockBannedWords: true }).code,
        'CHAT_BANNED_WORD'
    );
    assert.equal(checkChatFilters('нормальное сообщение', settings), null);
    assert.equal(
        checkChatFilters('https://example.com', { ...settings, chatBlockLinks: false }),
        null
    );
});

test('Пользователи: сохраняются IP, ник и смайлик, API отдаёт список только админу', async () => {
    const db = openDb(':memory:');
    recordVisitor(db, { ip: '203.0.113.5', nickname: 'Аня', emoji: '🛩️', now: 1000 });
    recordVisitor(db, { ip: '203.0.113.5', nickname: 'Аня', emoji: '🛩️', now: 2000 });
    recordVisitor(db, { ip: '203.0.113.5', nickname: 'Аня', emoji: '😀', now: 3000 });
    const list = listVisitors(db, { onlineIps: new Set(['203.0.113.5']) });
    assert.equal(list.total, 2);
    assert.equal(list.items.every((item) => item.online), true);
    assert.equal(listVisitors(db, { search: '203.0.113.5' }).total, 2);
    assert.equal(listVisitors(db, { search: 'Аня' }).total, 2);
    addChatMessage(db, { nickname: 'Аня', emoji: '🛩️', ip: '203.0.113.5', text: 'Привет', createdAt: 4000 });
    assert.equal(listChatMessages(db, 10)[0].ip, undefined);
    assert.equal(listChatMessages(db, 10, { includeIp: true })[0].ip, '203.0.113.5');
    db.close();

    const runtime = await makeRuntime();
    try {
        const publicState = await request(runtime.app).get('/api/public/state');
        assert.equal(publicState.status, 200);
        assert.equal(JSON.stringify(publicState.body).includes('203.0.113.5'), false);

        const unauth = await request(runtime.app).get('/api/admin/visitors');
        assert.equal(unauth.status, 401);

        recordVisitor(runtime.db, { ip: '198.51.100.7', nickname: 'Борис', emoji: '🎬', now: Date.now() });
        const agent = request.agent(runtime.app);
        await login(agent);
        const res = await agent.get('/api/admin/visitors?search=198.51.100.7');
        assert.equal(res.status, 200);
        assert.equal(res.body.total, 1);
        assert.equal(res.body.items[0].nickname, 'Борис');
        assert.equal(res.body.items[0].emoji, '🎬');
    } finally {
        await runtime.cleanup();
    }
});

test('Пользователи: удаление записи и очистка всех через API', async () => {
    const runtime = await makeRuntime();
    try {
        const unauthDelete = await request(runtime.app).delete('/api/admin/visitors/1');
        assert.equal(unauthDelete.status, 401);
        const unauthClear = await request(runtime.app).post('/api/admin/visitors/clear');
        assert.equal(unauthClear.status, 401);

        const v1 = recordVisitor(runtime.db, { ip: '198.51.100.8', nickname: 'Аня', emoji: '🍿', now: 1000 });
        const v2 = recordVisitor(runtime.db, { ip: '198.51.100.9', nickname: 'Борис', emoji: '🎬', now: 2000 });
        assert.ok(v1 && v1.id);
        assert.ok(v2 && v2.id);

        const agent = request.agent(runtime.app);
        await login(agent);

        const del = await agent.delete(`/api/admin/visitors/${v1.id}`);
        assert.equal(del.status, 200);
        assert.equal(del.body.ok, true);

        const missing = await agent.delete(`/api/admin/visitors/${v1.id}`);
        assert.equal(missing.status, 404);

        const afterDelete = await agent.get('/api/admin/visitors');
        assert.equal(afterDelete.status, 200);
        assert.equal(afterDelete.body.total, 1);
        assert.equal(afterDelete.body.items[0].id, v2.id);

        const cleared = await agent.post('/api/admin/visitors/clear');
        assert.equal(cleared.status, 200);
        assert.equal(cleared.body.ok, true);
        assert.equal(cleared.body.removed, 1);

        const empty = await agent.get('/api/admin/visitors');
        assert.equal(empty.body.total, 0);
        assert.deepEqual(empty.body.items, []);

        assert.equal(deleteVisitor(runtime.db, 999999), false);
        assert.equal(clearVisitors(runtime.db), 0);
    } finally {
        await runtime.cleanup();
    }
});

test('Socket.IO: сообщение со ссылкой не публикуется, а пользователь сохраняется с IP и смайликом', async () => {
    const runtime = await makeRuntime();
    let socket = null;
    try {
        const agent = request.agent(runtime.app);
        await login(agent);
        const chatSettings = await agent.patch('/api/admin/settings').send({
            chatEnabled: true,
            chatBlockLinks: true,
            chatBlockZalgo: true,
            chatAntiSpam: true
        });
        assert.equal(chatSettings.status, 200);

        await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
        const { port } = runtime.server.address();
        socket = ioClient(`http://127.0.0.1:${port}`, {
            transports: ['websocket'],
            reconnection: false,
            forceNew: true
        });
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Таймаут socket.io')), 5000);
            socket.once('connect', () => {
                clearTimeout(timer);
                resolve();
            });
        });
        const emitAck = (event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
        const joined = await emitAck('user:join', { nickname: 'Тестер', emoji: '🛩️' });
        assert.equal(joined.ok, true);
        assert.equal(joined.nickname, 'Тестер');
        assert.equal(joined.emoji, '🛩️');

        const link = await emitAck('chat:send', { text: 'https://example.com' });
        assert.equal(link.ok, false);
        assert.equal(link.code, 'CHAT_LINK_BLOCKED');

        const normal = await emitAck('chat:send', { text: 'Привет всем' });
        assert.equal(normal.ok, true);
        assert.equal(normal.message.text, 'Привет всем');
        assert.equal(normal.message.ip, undefined);

        const visitors = await agent.get('/api/admin/visitors');
        assert.equal(visitors.status, 200);
        assert.ok(visitors.body.items.some((item) => item.nickname === 'Тестер' && item.emoji === '🛩️'));
    } finally {
        if (socket) socket.close();
        await runtime.cleanup();
    }
});

test('Миграция: старые записи афиши переносятся в записи без фильма без дублей', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itd-afisha-migrate-'));
    const dbPath = path.join(dir, 'cinema.sqlite');
    let db = null;
    try {
        db = openDb(dbPath);
        const info = db
            .prepare(
                'INSERT INTO afisha_posters (title, description, image_file, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
            )
            .run('Старая афиша', 'Описание', 'afisha/posters/old.jpg', 100, 100);
        db.close();
        db = null;

        db = openDb(dbPath);
        const migrated = db.prepare('SELECT * FROM screenings WHERE legacy_afisha_id = ?').all(Number(info.lastInsertRowid));
        assert.equal(migrated.length, 1);
        assert.equal(migrated[0].media_id, null);
        assert.equal(migrated[0].starts_at, null);
        assert.equal(migrated[0].title_override, 'Старая афиша');
        assert.equal(migrated[0].description_override, 'Описание');
        assert.equal(migrated[0].auto_start, 0);
        assert.equal(db.prepare('SELECT COUNT(*) AS count FROM afisha_posters').get().count, 1);
        db.close();
        db = null;

        db = openDb(dbPath);
        assert.equal(
            db.prepare('SELECT COUNT(*) AS count FROM screenings WHERE legacy_afisha_id = ?').get(Number(info.lastInsertRowid)).count,
            1
        );
        db.close();
        db = null;
    } finally {
        if (db && db.open) db.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
});

test('Настройки: introMediaIds и флаги pre-roll читаются и сохраняются', () => {
    const db = openDb(':memory:');
    const intro = insertMedia(db, { title: 'Заставка', kind: 'intro', duration_sec: 10 });
    const saved = updateSettings(db, {
        introMediaIds: [intro],
        shuffleAds: true,
        shuffleIntros: true,
        adsOncePerDay: true,
        introsOncePerDay: true,
        chatBlockLinks: false,
        chatBlockZalgo: false,
        chatBlockBannedWords: true,
        chatAntiSpam: false
    });
    assert.deepEqual(saved.introMediaIds, [intro]);
    assert.equal(saved.introMediaId, intro);
    assert.equal(saved.shuffleAds, true);
    assert.equal(saved.introsOncePerDay, true);
    assert.equal(saved.chatBlockLinks, false);
    assert.equal(saved.chatBlockZalgo, false);
    assert.equal(saved.chatBlockBannedWords, true);
    assert.equal(saved.chatAntiSpam, false);
    assert.equal(getSettings(db).introMediaIds[0], intro);
    db.close();
});
