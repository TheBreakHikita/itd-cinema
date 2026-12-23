const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime, insertMedia, insertScreening } = require('./helpers');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

test('Очередь: цепочка после будущего сеанса и публичная афиша', async () => {
    const runtime = await makeRuntime();
    try {
        const a = insertMedia(runtime.db, { title: 'Фильм A', duration_sec: 100 });
        const b = insertMedia(runtime.db, { title: 'Фильм B', duration_sec: 200 });
        const c = insertMedia(runtime.db, { title: 'Фильм C', duration_sec: 300 });
        const anchor = insertScreening(runtime.db, a, Date.now() + 60 * 60 * 1000);
        const agent = request.agent(runtime.app);
        await login(agent);

        const first = await agent.post('/api/admin/queue').send({ mediaId: b, afterScreeningId: anchor });
        assert.equal(first.status, 201);
        assert.equal(first.body.item.isQueued, true);
        assert.equal(first.body.item.startsAt, null);
        assert.equal(first.body.item.queueAfterId, anchor);
        assert.equal(first.body.item.title, 'Фильм B');
        const bId = first.body.item.id;

        const second = await agent.post('/api/admin/queue').send({ mediaId: c, afterScreeningId: bId });
        assert.equal(second.status, 201);
        const cId = second.body.item.id;

        const state = await agent.get('/api/admin/state');
        assert.deepEqual(state.body.queue.map((i) => i.id), [bId, cId]);
        assert.equal(state.body.screenings.some((i) => i.id === bId), false);

        const pub = await request(runtime.app).get('/api/public/schedule');
        assert.deepEqual(pub.body.queue.map((i) => i.title), ['Фильм B', 'Фильм C']);
        assert.equal(pub.body.items.some((i) => i.id === bId || i.id === cId), false);

        // До старта якоря ничего не запускается.
        assert.equal(runtime.scheduler.check(Date.now()), false);
        assert.equal(runtime.playback.getSnapshot().active, false);

        const startA = await agent.post(`/api/admin/screenings/${anchor}/start`);
        assert.equal(startA.status, 200);
        assert.equal(runtime.playback.getSnapshot().screeningId, anchor);

        runtime.playback.finish(Date.now() + 1000);
        let snap = runtime.playback.getSnapshot();
        assert.equal(snap.active, true);
        assert.equal(snap.screeningId, bId);
        assert.equal(snap.mediaId, b);

        runtime.playback.finish(Date.now() + 2000);
        snap = runtime.playback.getSnapshot();
        assert.equal(snap.active, true);
        assert.equal(snap.screeningId, cId);
        assert.equal(snap.mediaId, c);

        runtime.playback.finish(Date.now() + 3000);
        assert.equal(runtime.playback.getSnapshot().active, false);
        const after = await agent.get('/api/admin/state');
        assert.equal(after.body.queue.length, 0);
    } finally {
        await runtime.cleanup();
    }
});

test('Очередь: вставка после якоря со существующей цепочкой даёт A → C → B', async () => {
    const runtime = await makeRuntime();
    try {
        const a = insertMedia(runtime.db, { title: 'A', duration_sec: 100 });
        const b = insertMedia(runtime.db, { title: 'B', duration_sec: 100 });
        const c = insertMedia(runtime.db, { title: 'C', duration_sec: 100 });
        const anchor = insertScreening(runtime.db, a, Date.now() + 60 * 60 * 1000);
        const agent = request.agent(runtime.app);
        await login(agent);

        const bRes = await agent.post('/api/admin/queue').send({ mediaId: b, afterScreeningId: anchor });
        const bId = bRes.body.item.id;
        const cRes = await agent.post('/api/admin/queue').send({ mediaId: c, afterScreeningId: anchor });
        const cId = cRes.body.item.id;

        const queue = (await agent.get('/api/admin/state')).body.queue;
        const cItem = queue.find((i) => i.id === cId);
        const bItem = queue.find((i) => i.id === bId);
        assert.equal(cItem.queueAfterId, anchor);
        assert.equal(bItem.queueAfterId, cId);

        runtime.playback.start({ mediaId: a, screeningId: anchor }, Date.now() - 100000);
        runtime.playback.finish(Date.now());
        assert.equal(runtime.playback.getSnapshot().screeningId, cId);
        runtime.playback.finish(Date.now() + 1000);
        assert.equal(runtime.playback.getSnapshot().screeningId, bId);
    } finally {
        await runtime.cleanup();
    }
});

test('Очередь: общая очередь FIFO, старт при простое, перестановка и приоритет цепочки', async () => {
    const runtime = await makeRuntime();
    try {
        const a = insertMedia(runtime.db, { title: 'A', duration_sec: 100 });
        const b = insertMedia(runtime.db, { title: 'B', duration_sec: 100 });
        const c = insertMedia(runtime.db, { title: 'C', duration_sec: 100 });
        const agent = request.agent(runtime.app);
        await login(agent);

        // При простое и пустой очереди фильм стартует сразу.
        const idleAdd = await agent.post('/api/admin/queue').send({ mediaId: a });
        assert.equal(idleAdd.status, 201);
        assert.equal(idleAdd.body.playback.active, true);
        assert.equal(idleAdd.body.playback.mediaId, a);
        const aScreeningId = idleAdd.body.item.id;
        runtime.playback.finish(Date.now());

        // Пока идёт A, B и C ждут в общей очереди.
        runtime.playback.start({ mediaId: a }, Date.now());
        const bRes = await agent.post('/api/admin/queue').send({ mediaId: b });
        const cRes = await agent.post('/api/admin/queue').send({ mediaId: c });
        assert.equal(bRes.body.playback.mediaId, a);
        const bId = bRes.body.item.id;
        const cId = cRes.body.item.id;
        assert.equal(bRes.body.item.queueAfterId, null);
        assert.equal(bRes.body.item.queuePosition, 1);
        assert.equal(cRes.body.item.queuePosition, 2);

        // Переставляем: сначала C, потом B.
        const reorder = await agent.patch('/api/admin/queue/order').send({ ids: [cId, bId] });
        assert.equal(reorder.status, 200);
        assert.deepEqual(reorder.body.queue.filter((i) => i.queuePosition).map((i) => i.id), [cId, bId]);

        runtime.playback.finish(Date.now());
        assert.equal(runtime.playback.getSnapshot().screeningId, cId);
        runtime.playback.finish(Date.now() + 1000);
        assert.equal(runtime.playback.getSnapshot().screeningId, bId);
        runtime.playback.finish(Date.now() + 2000);
        assert.equal(runtime.playback.getSnapshot().active, false);

        // Цепочка после завершившегося фильма важнее общей очереди.
        const aScreening = insertScreening(runtime.db, a, Date.now() - 1000);
        runtime.playback.start({ mediaId: a, screeningId: aScreening }, Date.now());
        const anchored = await agent.post('/api/admin/queue').send({ mediaId: b, afterScreeningId: aScreening });
        const general = await agent.post('/api/admin/queue').send({ mediaId: c });
        const anchoredId = anchored.body.item.id;
        const generalId = general.body.item.id;
        assert.ok(anchoredId > 0 && generalId > 0);

        runtime.playback.finish(Date.now());
        assert.equal(runtime.playback.getSnapshot().screeningId, anchoredId);
        runtime.playback.finish(Date.now() + 1000);
        assert.equal(runtime.playback.getSnapshot().screeningId, generalId);
        assert.ok(aScreeningId > 0);
    } finally {
        await runtime.cleanup();
    }
});

test('Очередь: ручной запуск, отмена и удаление цепочки, валидация', async () => {
    const runtime = await makeRuntime();
    try {
        const ready = insertMedia(runtime.db, { title: 'Готовый', duration_sec: 120 });
        const bad = insertMedia(runtime.db, { title: 'Не готов', status: 'queued', duration_sec: null });
        const a = insertScreening(runtime.db, ready, Date.now() + 60 * 60 * 1000);
        const agent = request.agent(runtime.app);
        await login(agent);

        const badMedia = await agent.post('/api/admin/queue').send({ mediaId: bad });
        assert.equal(badMedia.status, 409);
        const badAnchor = await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: 99999 });
        assert.equal(badAnchor.status, 404);

        const bRes = await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: a });
        const bId = bRes.body.item.id;
        const cRes = await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: bId });
        const cId = cRes.body.item.id;

        const badOrder = await agent.patch('/api/admin/queue/order').send({ ids: [bId] });
        assert.equal(badOrder.status, 409);

        // Ручной запуск B снимает привязку к очереди.
        const startB = await agent.post(`/api/admin/screenings/${bId}/start`);
        assert.equal(startB.status, 200);
        assert.equal(startB.body.playback.screeningId, bId);
        const rowB = runtime.db
            .prepare('SELECT status, queue_after_id, queue_position, starts_at FROM screenings WHERE id = ?')
            .get(bId);
        assert.equal(rowB.status, 'playing');
        assert.equal(rowB.queue_after_id, null);
        assert.equal(rowB.queue_position, null);
        assert.ok(rowB.starts_at > 0);
        runtime.playback.finish(Date.now());
        // После завершения B запускается его потомок C.
        assert.equal(runtime.playback.getSnapshot().screeningId, cId);
        runtime.playback.finish(Date.now() + 1000);

        // Отмена A отменяет потомков.
        const a2 = insertScreening(runtime.db, ready, Date.now() + 2 * 60 * 60 * 1000);
        const b2 = (await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: a2 })).body.item.id;
        const c2 = (await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: b2 })).body.item.id;
        const cancel = await agent.patch(`/api/admin/screenings/${a2}`).send({ status: 'cancelled' });
        assert.equal(cancel.status, 200);
        for (const id of [b2, c2]) {
            const row = runtime.db.prepare('SELECT status, queue_after_id, queue_position FROM screenings WHERE id = ?').get(id);
            assert.equal(row.status, 'cancelled');
            assert.equal(row.queue_after_id, null);
            assert.equal(row.queue_position, null);
        }

        // Удаление A удаляет потомков.
        const a3 = insertScreening(runtime.db, ready, Date.now() + 3 * 60 * 60 * 1000);
        const b3 = (await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: a3 })).body.item.id;
        const c3 = (await agent.post('/api/admin/queue').send({ mediaId: ready, afterScreeningId: b3 })).body.item.id;
        const del = await agent.delete(`/api/admin/screenings/${a3}`);
        assert.equal(del.status, 200);
        assert.equal(runtime.db.prepare('SELECT 1 AS x FROM screenings WHERE id = ?').get(b3), undefined);
        assert.equal(runtime.db.prepare('SELECT 1 AS x FROM screenings WHERE id = ?').get(c3), undefined);

        // Неготовый элемент очереди помечается missed, следующий запускается.
        const failedMedia = insertMedia(runtime.db, { title: 'Сломанный', status: 'failed', duration_sec: null });
        const brokenQueue = insertScreening(runtime.db, failedMedia, 0, { queue_position: 1 });
        const goodQueue = insertScreening(runtime.db, ready, 0, { queue_position: 2 });
        assert.equal(runtime.scheduler.check(Date.now()), true);
        const brokenRow = runtime.db.prepare('SELECT status, queue_position FROM screenings WHERE id = ?').get(brokenQueue);
        assert.equal(brokenRow.status, 'missed');
        assert.equal(brokenRow.queue_position, null);
        assert.equal(runtime.playback.getSnapshot().screeningId, goodQueue);
    } finally {
        await runtime.cleanup();
    }
});
