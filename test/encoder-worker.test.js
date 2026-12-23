const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const crypto = require('crypto');
const { makeRuntime, insertMedia } = require('./helpers');

// Подменяем тяжёлые ffmpeg-функции до загрузки worker, чтобы проверить пайплайн без ffmpeg.
const shared = require('../shared/transcode');
shared.probeMedia = async (config, file) => {
    if (String(file).endsWith('playback.mp4')) {
        return {
            durationSec: 120,
            width: 1280,
            height: 720,
            hasAudio: true,
            videoCodec: 'h264',
            audioCodec: 'aac',
            pixFmt: 'yuv420p'
        };
    }
    return {
        durationSec: 120,
        width: 1920,
        height: 1080,
        hasAudio: true,
        videoCodec: 'vp9',
        audioCodec: 'opus',
        pixFmt: 'yuv420p'
    };
};
shared.transcodeVideo = async (config, { output, onProgress, onLine }) => {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, Buffer.from('encoded-video-bytes'));
    if (onProgress) onProgress(100);
    if (onLine) onLine('speed=2.5x');
};
const worker = require('../src/worker');

const silent = { log() {}, warn() {}, error() {} };

function makeUpload(runtime, title) {
    const id = insertMedia(runtime.db, {
        title,
        status: 'processing',
        duration_sec: 120,
        playback_file: null
    });
    const rel = `work/${id}/source.mp4`;
    const workDir = path.join(runtime.config.workDir, String(id));
    fs.mkdirSync(workDir, { recursive: true });
    fs.writeFileSync(path.join(workDir, 'source.mp4'), Buffer.from('source-bytes'));
    runtime.db.prepare('UPDATE media SET source_path = ? WHERE id = ?').run(rel, id);
    return runtime.db.prepare('SELECT * FROM media WHERE id = ?').get(id);
}

test('Пайплайн worker: подготовка → ПК кодирует и загружает → финализация', async () => {
    const runtime = await makeRuntime({ MAX_HEIGHT: '720', ENCODER_CHUNK_BYTES: '1048576' });
    try {
        const row = makeUpload(runtime, 'Фильм через ПК');
        const prep = await worker.prepareMediaJob(runtime.config, runtime.db, row, runtime.encoders, silent);
        assert.equal(prep, 'prepared');
        const jobRow = runtime.db.prepare('SELECT * FROM encode_jobs WHERE media_id = ?').get(row.id);
        assert.equal(jobRow.state, 'ready');
        assert.equal(jobRow.source_size, 12);
        assert.equal(runtime.db.prepare('SELECT progress FROM media WHERE id = ?').get(row.id).progress, 50);

        runtime.encoders.setExternalEnabled(true);
        const code = runtime.encoders.createPairingCode();
        const paired = runtime.encoders.pair({ code: code.code, name: 'ПК-ТЕСТ', version: 'test' });
        const encoderRow = runtime.encoders.authenticateToken(paired.token);
        const job = runtime.encoders.claimRemoteJob(encoderRow);
        assert.equal(job.id, jobRow.id);
        assert.ok(job.leaseToken);

        const output = Buffer.from('encoded-video-bytes');
        const sha256 = crypto.createHash('sha256').update(output).digest('hex');
        runtime.encoders.initOutput(job.id, { size: output.length, sha256 }, paired.encoder.id, job.leaseToken);
        await runtime.encoders.putOutputChunk(
            job.id,
            0,
            Readable.from([output]),
            paired.encoder.id,
            job.leaseToken
        );
        const uploaded = await runtime.encoders.completeOutput(job.id, paired.encoder.id, job.leaseToken);
        assert.equal(uploaded.state, 'uploaded');

        const finalized = await worker.finalizeNextUploaded(runtime.config, runtime.db, runtime.encoders, silent);
        assert.equal(finalized, true);
        const media = runtime.db.prepare('SELECT * FROM media WHERE id = ?').get(row.id);
        assert.equal(media.status, 'ready');
        assert.equal(media.progress, 100);
        assert.equal(media.playback_file, `${row.id}/playback.mp4`);
        assert.equal(media.width, 1280);
        assert.equal(media.height, 720);
        assert.equal(media.duration_sec, 120);
        assert.equal(media.source_path, null);
        assert.equal(runtime.db.prepare('SELECT 1 AS x FROM encode_jobs WHERE id = ?').get(job.id), undefined);
        assert.equal(fs.existsSync(path.join(runtime.config.mediaDir, String(row.id), 'playback.mp4')), true);
        assert.equal(fs.existsSync(path.join(runtime.config.workDir, String(row.id))), false);
    } finally {
        await runtime.cleanup();
    }
});

test('Пайплайн worker: локальное кодирование на VPS и восстановление после рестарта', async () => {
    const runtime = await makeRuntime({ MAX_HEIGHT: '720' });
    try {
        runtime.encoders.setExternalEnabled(false);
        const row = makeUpload(runtime, 'Фильм на VPS');
        const prep = await worker.prepareMediaJob(runtime.config, runtime.db, row, runtime.encoders, silent);
        assert.equal(prep, 'prepared');
        const job = runtime.encoders.claimLocalJob(Date.now());
        assert.equal(job.media_id, row.id);
        await worker.encodeLocalJob(runtime.config, runtime.db, runtime.encoders, job, silent);
        assert.equal(runtime.db.prepare('SELECT state FROM encode_jobs WHERE id = ?').get(job.id).state, 'uploaded');
        assert.equal(await worker.finalizeNextUploaded(runtime.config, runtime.db, runtime.encoders, silent), true);
        assert.equal(runtime.db.prepare('SELECT status FROM media WHERE id = ?').get(row.id).status, 'ready');

        // Рестарт worker: processing с активным encode_jobs не сбрасывается, без задания — возвращается в очередь.
        const withJob = makeUpload(runtime, 'С активным заданием');
        runtime.encoders.createJob({
            mediaId: withJob.id,
            sourcePath: `work/${withJob.id}/source.mp4`,
            sourceSize: 12,
            sourceSha256: 'a'.repeat(64)
        });
        const withoutJob = makeUpload(runtime, 'Без задания');
        worker.reconcileStartupJobs(runtime.config, runtime.db, runtime.encoders, silent);
        assert.equal(runtime.db.prepare('SELECT status FROM media WHERE id = ?').get(withJob.id).status, 'processing');
        assert.equal(runtime.db.prepare('SELECT status FROM media WHERE id = ?').get(withoutJob.id).status, 'queued');
    } finally {
        await runtime.cleanup();
    }
});

test('Пайплайн worker: проверка результата кодирования', () => {
    const config = { maxHeight: 720, maxEncodedBytes: 1024 * 1024 };
    const source = { durationSec: 100, hasAudio: true };
    const good = {
        durationSec: 100,
        height: 720,
        videoCodec: 'h264',
        audioCodec: 'aac',
        pixFmt: 'yuv420p'
    };
    assert.doesNotThrow(() => worker.validateEncodedOutput(config, source, good, { duration_sec: 100 }, 5000));
    assert.throws(
        () => worker.validateEncodedOutput(config, source, { ...good, videoCodec: 'vp9' }, { duration_sec: 100 }, 5000),
        /не прошёл проверку/
    );
    assert.throws(
        () => worker.validateEncodedOutput(config, source, { ...good, height: 1080 }, { duration_sec: 100 }, 5000),
        /высота/
    );
    assert.throws(
        () => worker.validateEncodedOutput(config, source, { ...good, durationSec: 80 }, { duration_sec: 100 }, 5000),
        /длительность/
    );
});
