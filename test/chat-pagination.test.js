const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { makeRuntime } = require('./helpers');
const { addChatMessage, deleteChatMessage } = require('../src/chat');

test('Публичный чат: последняя страница, подгрузка старых сообщений и валидация', async () => {
    const runtime = await makeRuntime();
    try {
        for (let i = 1; i <= 120; i += 1) {
            addChatMessage(runtime.db, {
                nickname: i % 2 ? 'Аня' : 'Борис',
                text: `Сообщение ${i}`,
                createdAt: 1700000000000 + i
            });
        }

        const state = await request(runtime.app).get('/api/public/state');
        assert.equal(state.status, 200);
        assert.equal(state.body.chat.pageSize, 50);
        assert.equal(state.body.chat.hasMore, true);
        assert.equal(state.body.chat.messages.length, 50);
        assert.deepEqual(
            state.body.chat.messages.map((m) => m.id),
            Array.from({ length: 50 }, (_, index) => 71 + index)
        );

        const firstOlder = await request(runtime.app).get('/api/public/chat/messages?before=71&limit=30');
        assert.equal(firstOlder.status, 200);
        assert.equal(firstOlder.headers['cache-control'], 'no-store');
        assert.equal(firstOlder.body.hasMore, true);
        assert.deepEqual(
            firstOlder.body.messages.map((m) => m.id),
            Array.from({ length: 30 }, (_, index) => 41 + index)
        );
        assert.equal(firstOlder.body.messages[0].nickname, 'Аня');
        assert.equal(firstOlder.body.messages[0].text, 'Сообщение 41');

        const secondOlder = await request(runtime.app).get('/api/public/chat/messages?before=41&limit=30');
        assert.equal(secondOlder.status, 200);
        assert.equal(secondOlder.body.hasMore, true);
        assert.deepEqual(
            secondOlder.body.messages.map((m) => m.id),
            Array.from({ length: 30 }, (_, index) => 11 + index)
        );

        deleteChatMessage(runtime.db, 10);
        const lastOlder = await request(runtime.app).get('/api/public/chat/messages?before=11&limit=30');
        assert.equal(lastOlder.status, 200);
        assert.equal(lastOlder.body.hasMore, false);
        assert.deepEqual(
            lastOlder.body.messages.map((m) => m.id),
            [1, 2, 3, 4, 5, 6, 7, 8, 9]
        );

        const latestByDefault = await request(runtime.app).get('/api/public/chat/messages');
        assert.equal(latestByDefault.status, 200);
        assert.equal(latestByDefault.body.messages.length, 50);
        assert.equal(latestByDefault.body.hasMore, true);
        assert.equal(latestByDefault.body.messages.at(-1).id, 120);

        for (const query of ['before=0', 'before=abc', 'before=-1', 'limit=0', 'limit=101', 'limit=1.5']) {
            const bad = await request(runtime.app).get(`/api/public/chat/messages?${query}`);
            assert.equal(bad.status, 400, query);
            assert.equal(bad.body.error.code, 'BAD_REQUEST', query);
        }

        runtime.restrictions.setBan('203.0.113.50', { reason: 'Тест', durationMinutes: null });
        const banned = await request(runtime.app)
            .get('/api/public/chat/messages?limit=10')
            .set('X-Forwarded-For', '203.0.113.50');
        assert.equal(banned.status, 403);
        assert.equal(banned.body.error.code, 'IP_BANNED');
    } finally {
        await runtime.cleanup();
    }
});

test('Публичный чат: пустая история и границы размера страницы', async () => {
    const runtime = await makeRuntime();
    try {
        const empty = await request(runtime.app).get('/api/public/state');
        assert.equal(empty.status, 200);
        assert.deepEqual(empty.body.chat.messages, []);
        assert.equal(empty.body.chat.hasMore, false);

        for (let i = 1; i <= 5; i += 1) {
            addChatMessage(runtime.db, { nickname: 'Гость', text: `Текст ${i}`, createdAt: 1700000000000 + i });
        }

        const one = await request(runtime.app).get('/api/public/chat/messages?limit=1');
        assert.equal(one.status, 200);
        assert.equal(one.body.hasMore, true);
        assert.deepEqual(one.body.messages.map((m) => m.id), [5]);

        const all = await request(runtime.app).get('/api/public/chat/messages?limit=100');
        assert.equal(all.status, 200);
        assert.equal(all.body.hasMore, false);
        assert.deepEqual(all.body.messages.map((m) => m.id), [1, 2, 3, 4, 5]);
    } finally {
        await runtime.cleanup();
    }
});
