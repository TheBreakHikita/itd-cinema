const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const request = require('supertest');
const { openDb } = require('../src/db');
const { createPlayback } = require('../src/playback');
const { updateSettings } = require('../src/settings');
const { attachAd, updateAd } = require('../src/ads');
const { ADMIN_PASSWORD, makeRuntime, insertMedia } = require('./helpers');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

function setupPlayback() {
    const db = openDb(':memory:');
    const playback = createPlayback(db);
    const movie = insertMedia(db, { title: 'Фильм', duration_sec: 100 });
    const intro = insertMedia(db, {
        title: 'Заставка',
        kind: 'intro',
        duration_sec: 10,
        playback_file: 'intro/playback.mp4'
    });
    const ad1 = insertMedia(db, {
        title: 'Реклама 1',
        kind: 'intro',
        duration_sec: 5,
        playback_file: 'ad1/playback.mp4'
    });
    const ad2 = insertMedia(db, {
        title: 'Реклама 2',
        kind: 'intro',
        duration_sec: 7,
        playback_file: 'ad2/playback.mp4'
    });
    const adRow1 = attachAd(db, ad1, { emoji: '🍿', nickname: 'Автор 1', linkUrl: 'https://example.com/1' });
    const adRow2 = attachAd(db, ad2, { emoji: '🎬', nickname: 'Автор 2', linkUrl: 'https://example.com/2' });
    updateSettings(db, { introMediaId: intro });
    return { db, playback, movie, intro, ad1, ad2, adRow1, adRow2 };
}

test('Реклама: порядок роликов → заставка → фильм и метаданные в снимке', () => {
    const { db, playback, movie, ad1, ad2 } = setupPlayback();
    const start = playback.start({ mediaId: movie }, 1000);
    assert.equal(start.phase, 'ad');
    assert.equal(start.mediaId, movie);
    assert.equal(start.durationSec, 5);
    assert.equal(start.ad.id, ad1);
    assert.equal(start.ad.emoji, '🍿');
    assert.equal(start.ad.nickname, 'Автор 1');
    assert.equal(start.ad.linkUrl, 'https://example.com/1');
    assert.equal(start.ad.position, 1);
    assert.equal(start.ad.total, 2);
    assert.ok(start.media.streamUrl.includes(`/media/${ad1}/playback.mp4`));
    assert.equal(start.intro, null);

    assert.equal(playback.getSnapshot(4000).positionSec, 3);
    assert.equal(playback.tick(5999), false);
    assert.equal(playback.tick(6000), true);
    const second = playback.getSnapshot(6000);
    assert.equal(second.phase, 'ad');
    assert.equal(second.ad.id, ad2);
    assert.equal(second.ad.position, 2);
    assert.equal(second.ad.total, 2);
    assert.equal(second.durationSec, 7);
    assert.equal(second.positionSec, 0);

    assert.equal(playback.tick(12999), false);
    assert.equal(playback.tick(13000), true);
    const intro = playback.getSnapshot(13000);
    assert.equal(intro.phase, 'intro');
    assert.equal(intro.ad, null);
    assert.ok(intro.intro);
    assert.equal(intro.durationSec, 10);

    assert.equal(playback.tick(23000), true);
    const feature = playback.getSnapshot(23000);
    assert.equal(feature.phase, 'feature');
    assert.equal(feature.durationSec, 100);
    assert.equal(feature.positionSec, 0);
    assert.ok(feature.media.streamUrl.includes(`/media/${movie}/playback.mp4`));
    db.close();
});

test('Реклама: пауза, перемотка и пропуск выключенных роликов', () => {
    const { db, playback, movie, ad1, ad2, adRow1, adRow2 } = setupPlayback();
    updateAd(db, adRow1, { enabled: false });

    const start = playback.start({ mediaId: movie }, 1000);
    assert.equal(start.phase, 'ad');
    assert.equal(start.ad.id, ad2);
    assert.equal(start.ad.position, 1);
    assert.equal(start.ad.total, 1);

    playback.pause(2000);
    assert.equal(playback.getSnapshot(9000).positionSec, 1);
    playback.seek(7, 9500);
    const resumed = playback.resume(10000);
    assert.equal(resumed.phase, 'intro');
    assert.equal(resumed.positionSec, 0);

    // Перемотка за конец заставки переключает на фильм.
    const skipped = playback.seek(999, 12000);
    assert.equal(skipped.phase, 'feature');
    db.close();

    // Ролик можно вернуть и изменить порядок через reorderAds.
    const second = setupPlayback();
    const { reorderAds } = require('../src/ads');
    reorderAds(second.db, [second.adRow2, second.adRow1]);
    const reordered = second.playback.start({ mediaId: second.movie }, 500);
    assert.equal(reordered.ad.id, second.ad2);
    assert.equal(reordered.ad.position, 1);
    assert.equal(updateAd(second.db, second.adRow2, { enabled: false }).enabled, 0);
    second.db.close();
});

test('Реклама: цепочка показа и новый запуск после простоя', () => {
    const { db, playback, movie, intro } = setupPlayback();
    const movie2 = insertMedia(db, { title: 'Второй фильм', duration_sec: 50 });

    playback.start({ mediaId: movie }, 1000);
    playback.tick(6000);
    playback.tick(13000);
    playback.tick(23000);
    playback.tick(123000);
    assert.equal(playback.getSnapshot(200000).active, false);

    const fresh = playback.start({ mediaId: movie }, 300000);
    assert.equal(fresh.phase, 'ad');
    assert.ok(fresh.ad);

    playback.finish(301000);
    const continued = playback.start({ mediaId: movie2, continueShow: true }, 302000);
    assert.equal(continued.phase, 'feature');
    assert.equal(continued.ad, null);
    assert.equal(continued.intro, null);
    assert.ok(continued.media.streamUrl.includes(`/media/${movie2}/playback.mp4`));

    // После остановки и нового запуска реклама и заставка снова играют.
    playback.finish(400000);
    const restarted = playback.start({ mediaId: movie }, 500000);
    assert.equal(restarted.phase, 'ad');
    assert.ok(intro);
    db.close();
});

test('Админка: загрузка рекламы, метаданные, выбор, порядок и удаление', async () => {
    const runtime = await makeRuntime({ UPLOAD_CHUNK_BYTES: '4' });
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const badLink = await agent.post('/api/admin/media/upload/init').send({
            name: 'bad.mp4',
            size: 4,
            kind: 'ad',
            linkUrl: 'javascript:alert(1)'
        });
        assert.equal(badLink.status, 400);

        const badEmoji = await agent.post('/api/admin/media/upload/init').send({
            name: 'bad.mp4',
            size: 4,
            kind: 'ad',
            emoji: 'not-an-emoji'
        });
        assert.equal(badEmoji.status, 400);

        const uploadAd = async (title, emoji, nickname, linkUrl) => {
            const init = await agent.post('/api/admin/media/upload/init').send({
                name: `${title}.mp4`,
                size: 4,
                kind: 'ad',
                title,
                emoji,
                nickname,
                linkUrl
            });
            assert.equal(init.status, 201);
            const part = await agent
                .put(`/api/admin/media/upload/${init.body.uploadId}/chunk/0`)
                .set('Content-Type', 'application/octet-stream')
                .send(Buffer.from('abcd'));
            assert.equal(part.status, 200);
            const complete = await agent.post(`/api/admin/media/upload/${init.body.uploadId}/complete`);
            assert.equal(complete.status, 201);
            assert.equal(complete.body.item.kind, 'ad');
            runtime.db
                .prepare("UPDATE media SET status = 'ready', duration_sec = 6 WHERE id = ?")
                .run(complete.body.item.id);
            return complete.body.item.id;
        };

        const media1 = await uploadAd('Реклама A', '🍿', 'Автор A', 'https://example.com/a');
        const media2 = await uploadAd('Реклама B', '🎬', 'Автор B', 'https://example.com/b');

        const state = await agent.get('/api/admin/state');
        assert.equal(state.status, 200);
        assert.equal(state.body.ads.length, 2);
        assert.equal(state.body.media.some((m) => m.id === media1), false);
        assert.equal(state.body.intros.some((m) => m.id === media1), false);
        const [ad1, ad2] = state.body.ads;
        assert.equal(ad1.mediaId || ad1.id, media1);
        assert.equal(ad1.emoji, '🍿');
        assert.equal(ad1.nickname, 'Автор A');
        assert.equal(ad1.linkUrl, 'https://example.com/a');
        assert.equal(ad1.enabled, true);

        const reordered = await agent.patch('/api/admin/ads/order').send({ ids: [ad2.adId, ad1.adId] });
        assert.equal(reordered.status, 200);
        assert.deepEqual(reordered.body.ads.map((a) => a.adId), [ad2.adId, ad1.adId]);

        const disabled = await agent.patch(`/api/admin/ads/${ad1.adId}`).send({
            enabled: false,
            emoji: '🍿',
            nickname: 'Новый ник',
            linkUrl: 'https://example.com/new'
        });
        assert.equal(disabled.status, 200);
        assert.equal(disabled.body.item.enabled, false);
        assert.equal(disabled.body.item.nickname, 'Новый ник');
        assert.equal(disabled.body.item.linkUrl, 'https://example.com/new');
        assert.equal(disabled.body.item.emoji, '🍿');

        const removed = await agent.delete(`/api/admin/media/${media2}`);
        assert.equal(removed.status, 200);
        const after = await agent.get('/api/admin/state');
        assert.equal(after.body.ads.length, 1);
        assert.equal(after.body.ads[0].adId, ad1.adId);
    } finally {
        await runtime.cleanup();
    }
});

test('БД: старая таблица playback пересобирается и сохраняет текущий показ', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itd-cinema-playback-migrate-'));
    const dbPath = path.join(dir, 'old.sqlite');
    let db = null;
    try {
        const raw = new Database(dbPath);
        raw.exec(`
            CREATE TABLE media (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                duration_sec REAL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE screenings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                media_id INTEGER NOT NULL,
                starts_at INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'scheduled',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE playback (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                media_id INTEGER NOT NULL,
                screening_id INTEGER,
                intro_media_id INTEGER,
                phase TEXT NOT NULL DEFAULT 'feature' CHECK (phase IN ('intro', 'feature')),
                is_playing INTEGER NOT NULL DEFAULT 0,
                position_sec REAL NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL,
                duration_sec REAL NOT NULL DEFAULT 0
            );
            INSERT INTO media (title, status, duration_sec, created_at, updated_at)
                VALUES ('Старый фильм', 'ready', 100, 1, 1);
            INSERT INTO playback (id, media_id, phase, is_playing, position_sec, updated_at, duration_sec)
                VALUES (1, 1, 'intro', 1, 3, 1000, 10);
        `);
        raw.close();

        db = openDb(dbPath);
        const playbackColumns = db.prepare('PRAGMA table_info(playback)').all().map((c) => c.name);
        assert.ok(playbackColumns.includes('ad_media_id'));
        assert.ok(playbackColumns.includes('ad_queue_json'));
        assert.ok(playbackColumns.includes('ad_index'));
        assert.ok(playbackColumns.includes('ad_total'));
        const row = db.prepare('SELECT * FROM playback WHERE id = 1').get();
        assert.equal(row.phase, 'intro');
        assert.equal(row.position_sec, 3);
        assert.equal(row.duration_sec, 10);
        const tableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playback'").get().sql;
        assert.match(tableSql, /'ad'/);
        db.prepare("UPDATE playback SET phase = 'ad' WHERE id = 1").run();
        assert.equal(db.prepare('SELECT phase FROM playback WHERE id = 1').get().phase, 'ad');
        const mediaColumns = db.prepare('PRAGMA table_info(media)').all().map((c) => c.name);
        assert.ok(mediaColumns.includes('remote_priority'));
        const jobColumns = db.prepare('PRAGMA table_info(encode_jobs)').all().map((c) => c.name);
        assert.ok(jobColumns.includes('remote_priority'));
        db.close();
        db = null;
    } finally {
        if (db && db.open) db.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
});
