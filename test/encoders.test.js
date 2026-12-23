const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime, insertMedia } = require('./helpers');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

function makeSourceJob(runtime, title = 'Фильм для ПК') {
    const id = insertMedia(runtime.db, { title, status: 'processing', duration_sec: 120 });
    const rel = `work/${id}/source.mp4`;
    const workDir = path.join(runtime.config.workDir, String(id));
    const sourceBuffer = Buffer.from('source-video-content-for-test');
    fs.mkdirSync(workDir, { recursive: true });
    fs.writeFileSync(path.join(workDir, 'source.mp4'), sourceBuffer);
    runtime.db.prepare('UPDATE media SET source_path = ? WHERE id = ?').run(rel, id);
    const jobId = runtime.encoders.createJob({
        mediaId: id,
        sourcePath: rel,
        sourceSize: sourceBuffer.length,
        sourceSha256: crypto.createHash('sha256').update(sourceBuffer).digest('hex')
    });
    return { mediaId: id, jobId, sourceSize: sourceBuffer.length };
}

test('Кодировщики: привязка, переключатели, аренда, исходник и загрузка результата', async () => {
    const runtime = await makeRuntime({ ENCODER_CHUNK_BYTES: '1048576' });
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const pairCode = await agent.post('/api/admin/encoders/pairing-code');
        assert.equal(pairCode.status, 201);
        assert.match(pairCode.body.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

        const pair = await request(runtime.app).post('/api/encoder/pair').send({
            code: pairCode.body.code,
            name: 'Тестовый ПК',
            version: 'test',
            capabilities: { test: true }
        });
        assert.equal(pair.status, 201);
        assert.ok(pair.body.token);
        const token = pair.body.token;
        const encoderId = pair.body.encoder.id;

        const reused = await request(runtime.app).post('/api/encoder/pair').send({
            code: pairCode.body.code,
            name: 'Второй ПК'
        });
        assert.equal(reused.status, 400);

        const auth = (req) => req.set('Authorization', `Bearer ${token}`);
        const heartbeat = await auth(request(runtime.app).post('/api/encoder/heartbeat')).send({
            status: 'idle',
            version: 'test',
            jobId: null,
            leaseToken: null,
            progress: 0
        });
        assert.equal(heartbeat.status, 200);
        assert.equal(heartbeat.body.allowed, false);
        assert.equal(heartbeat.body.externalEncodingEnabled, false);

        const state = await agent.get('/api/admin/state');
        assert.equal(state.body.encoders.length, 1);
        assert.equal(state.body.encoders[0].name, 'Тестовый ПК');
        assert.equal(state.body.encoders[0].online, true);

        const { mediaId, jobId, sourceSize } = makeSourceJob(runtime);

        // Внешнее кодирование выключено — задание не выдаётся.
        const noClaim = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(noClaim.status, 204);

        const enable = await agent.patch('/api/admin/settings').send({ externalEncodingEnabled: true });
        assert.equal(enable.status, 200);
        assert.equal(enable.body.settings.externalEncodingEnabled, true);

        const claim = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(claim.status, 200);
        const job = claim.body.job;
        assert.equal(job.id, jobId);
        assert.equal(job.mediaId, mediaId);
        assert.ok(job.leaseToken);
        assert.equal(job.profile.videoCodec, 'libx264');

        const secondClaim = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(secondClaim.status, 204);

        const wrongLease = await auth(request(runtime.app).get(`/api/encoder/jobs/${jobId}/source`))
            .set('X-Lease-Token', 'wrong');
        assert.equal(wrongLease.status, 403);

        const source = await auth(request(runtime.app).get(`/api/encoder/jobs/${jobId}/source`))
            .set('X-Lease-Token', job.leaseToken);
        assert.equal(source.status, 200);
        assert.equal(Number(source.headers['content-length']), sourceSize);

        const partial = await auth(request(runtime.app).get(`/api/encoder/jobs/${jobId}/source`))
            .set('X-Lease-Token', job.leaseToken)
            .set('Range', 'bytes=7-11');
        assert.equal(partial.status, 206);
        assert.equal(partial.headers['content-range'], `bytes 7-11/${sourceSize}`);

        const progress = await auth(request(runtime.app).post(`/api/encoder/jobs/${jobId}/progress`)).send({
            progress: 50,
            leaseToken: job.leaseToken
        });
        assert.equal(progress.status, 200);
        assert.equal(runtime.db.prepare('SELECT progress FROM media WHERE id = ?').get(mediaId).progress, 73);

        // Выключение внешнего кодирования отзывает аренду.
        const disableExternal = await agent.patch('/api/admin/settings').send({ externalEncodingEnabled: false });
        assert.equal(disableExternal.status, 200);
        let jobRow = runtime.db.prepare('SELECT state, owner_encoder_id FROM encode_jobs WHERE id = ?').get(jobId);
        assert.equal(jobRow.state, 'ready');
        assert.equal(jobRow.owner_encoder_id, null);
        const cancelledBeat = await auth(request(runtime.app).post('/api/encoder/heartbeat')).send({
            status: 'encoding',
            jobId,
            leaseToken: job.leaseToken,
            progress: 50
        });
        assert.equal(cancelledBeat.body.cancel, true);
        assert.equal(cancelledBeat.body.allowed, false);

        await agent.patch('/api/admin/settings').send({ externalEncodingEnabled: true });
        const claimAgain = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(claimAgain.status, 200);
        const lease2 = claimAgain.body.job.leaseToken;

        // Истёкшая аренда возвращает задание в очередь.
        runtime.db
            .prepare('UPDATE encode_jobs SET lease_expires_at = ? WHERE id = ?')
            .run(Date.now() - 1000, jobId);
        assert.equal(runtime.encoders.expireLeases(Date.now()), 1);
        jobRow = runtime.db.prepare('SELECT state, attempts FROM encode_jobs WHERE id = ?').get(jobId);
        assert.equal(jobRow.state, 'ready');
        assert.equal(jobRow.attempts, 1);

        const claim3 = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(claim3.status, 200);
        const lease3 = claim3.body.job.leaseToken;

        // Выключение конкретного компьютера отзывает его аренду.
        const disableEncoder = await agent.patch(`/api/admin/encoders/${encoderId}`).send({ enabled: false });
        assert.equal(disableEncoder.status, 200);
        jobRow = runtime.db.prepare('SELECT state FROM encode_jobs WHERE id = ?').get(jobId);
        assert.equal(jobRow.state, 'ready');
        const disabledClaim = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(disabledClaim.status, 204);
        await agent.patch(`/api/admin/encoders/${encoderId}`).send({ enabled: true });

        const claim4 = await auth(request(runtime.app).post('/api/encoder/jobs/claim')).send({});
        assert.equal(claim4.status, 200);
        const lease4 = claim4.body.job.leaseToken;
        assert.ok(lease4 && lease4 !== lease2 && lease4 !== lease3);

        const output = Buffer.from('encoded-video-result-for-test');
        const sha256 = crypto.createHash('sha256').update(output).digest('hex');
        const init = await auth(request(runtime.app).post(`/api/encoder/jobs/${jobId}/output/init`)).send({
            size: output.length,
            sha256,
            leaseToken: lease4
        });
        assert.equal(init.status, 200);
        assert.equal(init.body.chunks, 1);
        assert.deepEqual(init.body.uploaded, []);

        const chunk = await auth(request(runtime.app).put(`/api/encoder/jobs/${jobId}/output/chunk/0`))
            .set('Content-Type', 'application/octet-stream')
            .set('X-Lease-Token', lease4)
            .send(output);
        assert.equal(chunk.status, 200);

        const complete = await auth(request(runtime.app).post(`/api/encoder/jobs/${jobId}/output/complete`)).send({
            leaseToken: lease4
        });
        assert.equal(complete.status, 200);
        assert.equal(complete.body.job.state, 'uploaded');
        jobRow = runtime.db.prepare('SELECT state, output_size FROM encode_jobs WHERE id = ?').get(jobId);
        assert.equal(jobRow.state, 'uploaded');
        assert.equal(jobRow.output_size, output.length);
        assert.equal(runtime.db.prepare('SELECT progress FROM media WHERE id = ?').get(mediaId).progress, 95);
        assert.equal(fs.existsSync(path.join(runtime.config.workDir, String(mediaId), 'playback.mp4')), true);

        // Отзыв помощника закрывает доступ по токену.
        const revoke = await agent.delete(`/api/admin/encoders/${encoderId}`);
        assert.equal(revoke.status, 200);
        const afterRevoke = await auth(request(runtime.app).post('/api/encoder/heartbeat')).send({ status: 'idle' });
        assert.equal(afterRevoke.status, 401);
    } finally {
        await runtime.cleanup();
    }
});

test('Кодировщики: неверный код, release и локальный выбор задания', async () => {
    const runtime = await makeRuntime();
    try {
        const badPair = await request(runtime.app).post('/api/encoder/pair').send({ code: 'ZZZZ-ZZZZ', name: 'X' });
        assert.equal(badPair.status, 400);

        const { mediaId, jobId } = makeSourceJob(runtime);
        // Внешнее выключено — задание забирает локальный кодировщик сразу.
        const local = runtime.encoders.claimLocalJob(Date.now());
        assert.equal(local.id, jobId);
        assert.equal(local.media_id, mediaId);
        assert.equal(runtime.encoders.claimLocalJob(Date.now()), null);

        runtime.encoders.failLocalJob(jobId, 'тестовая ошибка');
        let row = runtime.db.prepare('SELECT state, attempts FROM encode_jobs WHERE id = ?').get(jobId);
        assert.equal(row.state, 'ready');
        assert.equal(row.attempts, 1);

        const local2 = runtime.encoders.claimLocalJob(Date.now());
        assert.equal(local2.id, jobId);
        runtime.encoders.releaseJob(jobId, { encoderId: null, leaseToken: null, failed: false });
        row = runtime.db.prepare('SELECT state, attempts FROM encode_jobs WHERE id = ?').get(jobId);
        assert.equal(row.state, 'ready');
        assert.equal(row.attempts, 1);
    } finally {
        await runtime.cleanup();
    }
});

test('Кодировщики: приоритет внешнего компьютера для выбранного видео', async () => {
    const runtime = await makeRuntime({
        ENCODER_LOCAL_GRACE_MS: '5000',
        ENCODER_PRIORITY_WAIT_MS: '60000',
        ENCODER_ONLINE_WINDOW_MS: '120000'
    });
    try {
        const now = Date.now();
        runtime.encoders.setExternalEnabled(true);
        const pairing = runtime.encoders.createPairingCode(now);
        const paired = runtime.encoders.pair({ code: pairing.code, name: 'Домашний ПК', version: 'test', capabilities: {} }, now);
        const encoderId = paired.encoder.id;
        runtime.db.prepare('UPDATE encoders SET last_seen_at = ? WHERE id = ?').run(now, encoderId);

        const regular = makeSourceJob(runtime, 'Обычный фильм');
        runtime.db.prepare('UPDATE encode_jobs SET created_at = ? WHERE id = ?').run(now - 10000, regular.jobId);

        const priority = makeSourceJob(runtime, 'Приоритетный фильм');
        runtime.db.prepare('UPDATE media SET remote_priority = 1 WHERE id = ?').run(priority.mediaId);
        const oldJob = runtime.db.prepare('SELECT * FROM encode_jobs WHERE id = ?').get(priority.jobId);
        const priorityJobId = runtime.encoders.createJob({
            mediaId: priority.mediaId,
            sourcePath: oldJob.source_path,
            sourceSize: oldJob.source_size,
            sourceSha256: oldJob.source_sha256
        });

        // Внешний ПК берёт приоритетное задание первым, даже если оно новее.
        const remote = runtime.encoders.claimRemoteJob({ id: encoderId }, now);
        assert.equal(remote.id, priorityJobId);
        runtime.encoders.releaseJob(remote.id, { encoderId, leaseToken: remote.leaseToken, failed: false }, now);

        // Локальный VPS пока не берёт приоритетное задание, но берёт обычное.
        const localRegular = runtime.encoders.claimLocalJob(now);
        assert.equal(localRegular.id, regular.jobId);
        assert.equal(runtime.encoders.claimLocalJob(now), null);

        // После страховочного ожидания приоритетное задание может взять VPS.
        const localPriority = runtime.encoders.claimLocalJob(now + 61000);
        assert.equal(localPriority.id, priorityJobId);
    } finally {
        await runtime.cleanup();
    }
});
