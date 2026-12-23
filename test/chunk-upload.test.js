const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime } = require('./helpers');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

async function initUpload(agent, size, overrides = {}) {
    const res = await agent.post('/api/admin/media/upload/init').send({
        name: 'movie.mp4',
        size,
        title: 'Фильм частями',
        ...overrides
    });
    assert.equal(res.status, 201);
    return res.body;
}

test('Chunk upload: файл собирается из частей и попадает в очередь', async () => {
    const runtime = await makeRuntime({ UPLOAD_CHUNK_BYTES: '4' });
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const init = await initUpload(agent, 10);
        assert.match(init.uploadId, /^[0-9a-f-]{36}$/i);
        assert.equal(init.chunkSize, 4);
        assert.equal(init.totalChunks, 3);

        const chunks = [Buffer.from('abcd'), Buffer.from('efgh'), Buffer.from('ij')];
        for (let index = 0; index < chunks.length; index += 1) {
            const res = await agent
                .put(`/api/admin/media/upload/${init.uploadId}/chunk/${index}`)
                .set('Content-Type', 'application/octet-stream')
                .send(chunks[index]);
            assert.equal(res.status, 200);
            assert.equal(res.body.ok, true);
        }

        const complete = await agent.post(`/api/admin/media/upload/${init.uploadId}/complete`);
        assert.equal(complete.status, 201);
        assert.equal(complete.body.item.title, 'Фильм частями');
        assert.equal(complete.body.item.status, 'queued');
        assert.equal(complete.body.item.sizeBytes, 10);

        const sourcePath = path.join(runtime.config.workDir, String(complete.body.item.id), 'source.mp4');
        assert.equal(fs.readFileSync(sourcePath, 'utf8'), 'abcdefghij');
        assert.equal(fs.existsSync(path.join(runtime.config.incomingDir, 'chunks', init.uploadId)), false);
    } finally {
        await runtime.cleanup();
    }
});

test('Chunk upload: повторная часть перезаписывается, нехватка части возвращает 409', async () => {
    const runtime = await makeRuntime({ UPLOAD_CHUNK_BYTES: '4' });
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const init = await initUpload(agent, 8);
        const part0 = await agent
            .put(`/api/admin/media/upload/${init.uploadId}/chunk/0`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('XXXX'));
        assert.equal(part0.status, 200);
        const retry0 = await agent
            .put(`/api/admin/media/upload/${init.uploadId}/chunk/0`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('abcd'));
        assert.equal(retry0.status, 200);

        const incomplete = await agent.post(`/api/admin/media/upload/${init.uploadId}/complete`);
        assert.equal(incomplete.status, 409);
        assert.equal(incomplete.body.error.code, 'UPLOAD_INCOMPLETE');

        const part1 = await agent
            .put(`/api/admin/media/upload/${init.uploadId}/chunk/1`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('efgh'));
        assert.equal(part1.status, 200);
        const complete = await agent.post(`/api/admin/media/upload/${init.uploadId}/complete`);
        assert.equal(complete.status, 201);
    } finally {
        await runtime.cleanup();
    }
});

test('Chunk upload: неверный размер части, отсутствие лимита размера и отмена', async () => {
    const runtime = await makeRuntime({ UPLOAD_CHUNK_BYTES: '4' });
    try {
        const anon = request(runtime.app);
        const anonInit = await anon.post('/api/admin/media/upload/init').send({ name: 'a.mp4', size: 4 });
        assert.equal(anonInit.status, 401);

        const agent = request.agent(runtime.app);
        await login(agent);

        const oldLimitBytes = 8 * 1024 * 1024 * 1024;
        const big = await agent
            .post('/api/admin/media/upload/init')
            .send({ name: 'big.mp4', size: oldLimitBytes + 1, title: 'Большой фильм' });
        assert.equal(big.status, 201);
        assert.ok(big.body.totalChunks > 1);
        const bigCancel = await agent.delete(`/api/admin/media/upload/${big.body.uploadId}`);
        assert.equal(bigCancel.status, 200);

        const badExt = await agent.post('/api/admin/media/upload/init').send({ name: 'a.txt', size: 4 });
        assert.equal(badExt.status, 400);
        assert.equal(badExt.body.error.code, 'BAD_FILE_TYPE');

        const init = await initUpload(agent, 6);
        const wrongSize = await agent
            .put(`/api/admin/media/upload/${init.uploadId}/chunk/0`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('ab'));
        assert.equal(wrongSize.status, 400);
        assert.equal(wrongSize.body.error.code, 'BAD_CHUNK_SIZE');

        const badIndex = await agent
            .put(`/api/admin/media/upload/${init.uploadId}/chunk/5`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('abcd'));
        assert.equal(badIndex.status, 400);
        assert.equal(badIndex.body.error.code, 'BAD_CHUNK_INDEX');

        const cancelled = await agent.delete(`/api/admin/media/upload/${init.uploadId}`);
        assert.equal(cancelled.status, 200);
        const afterCancel = await agent
            .put(`/api/admin/media/upload/${init.uploadId}/chunk/0`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('abcd'));
        assert.equal(afterCancel.status, 404);
        assert.equal(fs.existsSync(path.join(runtime.config.incomingDir, 'chunks', init.uploadId)), false);
    } finally {
        await runtime.cleanup();
    }
});
