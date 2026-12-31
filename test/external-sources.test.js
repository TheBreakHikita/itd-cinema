const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime } = require('./helpers');
const { openDb } = require('../src/db');
const { claimNext } = require('../src/worker');
const {
    detectSource,
    isYoutubeUrl,
    extractIframeSrc,
    findAllohaPlayerUrl,
    isPrivateIp
} = require('../src/sources');

const publicDir = path.join(__dirname, '..', 'public');
const indexSource = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const styleSource = fs.readFileSync(path.join(publicDir, 'style.css'), 'utf8');
const viewerSource = fs.readFileSync(path.join(publicDir, 'js', 'viewer.js'), 'utf8');
const adminHtml = fs.readFileSync(path.join(publicDir, 'admin.html'), 'utf8');
const adminJs = fs.readFileSync(path.join(publicDir, 'js', 'admin.js'), 'utf8');
const renderSource = fs.readFileSync(path.join(__dirname, '..', 'render.js'), 'utf8');

async function login(agent) {
    const res = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200);
}

test('Источники: YouTube, ВК, Rutube, Alloha и iframe распознаются, live отклоняется', async () => {
    assert.equal(isYoutubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(isYoutubeUrl('https://example.com/watch?v=dQw4w9WgXcQ'), false);

    const youtube = await detectSource('https://youtu.be/dQw4w9WgXcQ');
    assert.equal(youtube.sourceType, 'youtube');

    const vk = await detectSource('https://vk.com/video-123_456');
    assert.equal(vk.sourceType, 'vk');
    const vkVideo = await detectSource('https://vkvideo.ru/video-123_456');
    assert.equal(vkVideo.sourceType, 'vk');
    await assert.rejects(() => detectSource('https://vk.com/live-123'), /Прямые эфиры ВК/);

    const rutube = await detectSource('https://rutube.ru/video/abcdef123456/');
    assert.equal(rutube.sourceType, 'rutube');
    const rutubeEmbed = await detectSource('https://rutube.ru/play/embed/abcdef123456/');
    assert.equal(rutubeEmbed.sourceType, 'rutube');
    await assert.rejects(() => detectSource('https://rutube.ru/live/abcdef/'), /Прямые эфиры Rutube/);

    const iframeCode = '<iframe src="https://player.example.com/embed/123" allowfullscreen></iframe>';
    assert.equal(extractIframeSrc(iframeCode), 'https://player.example.com/embed/123');
    const iframe = await detectSource(iframeCode);
    assert.equal(iframe.sourceType, 'iframe');
    assert.equal(iframe.url, 'https://player.example.com/embed/123');
    assert.equal(iframe.meta.control, 'manual');

    const directIframe = await detectSource('https://player.example.com/embed/123');
    assert.equal(directIframe.sourceType, 'iframe');

    const allohaUrl = 'https://Anabiosis-as.standoffyc.com/?token_movie=aa6a094562c19bb8a423f949658f19&token=fdWwRaoDOtQZi7q0U1aPCpJhLrzLKV';
    const allohaHref = new URL(allohaUrl).href;
    const alloha = await detectSource(allohaUrl);
    assert.equal(alloha.sourceType, 'alloha');
    assert.equal(alloha.url, allohaHref);
    assert.equal(alloha.meta.control, 'manual');

    const allohaFromIframe = await detectSource(`<iframe src="${allohaUrl}"></iframe>`);
    assert.equal(allohaFromIframe.sourceType, 'alloha');

    await assert.rejects(() => detectSource('http://player.example.com/embed/123'), /https/);
    await assert.rejects(() => detectSource('javascript:alert(1)'), /http/);
    await assert.rejects(() => detectSource('https://user:pass@player.example.com/embed/123'), /логин и пароль/);
});

test('Источники: Alloha извлекается из HTML страницы, приватные адреса запрещены', () => {
    const html = `
        <script>
            window.player = "https:\\/\\/Anabiosis-as.standoffyc.com\\/?token_movie=abc&amp;token=def";
        </script>
    `;
    assert.equal(
        findAllohaPlayerUrl(html),
        'https://anabiosis-as.standoffyc.com/?token_movie=abc&token=def'
    );
    assert.equal(
        findAllohaPlayerUrl('<iframe src="https://Anabiosis-as.standoffyc.com/?token_movie=abc&token=def"></iframe>'),
        'https://anabiosis-as.standoffyc.com/?token_movie=abc&token=def'
    );
    assert.equal(findAllohaPlayerUrl('<iframe src="https://example.com/embed/1"></iframe>'), null);

    for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fc00::1', 'fe80::1']) {
        assert.equal(isPrivateIp(ip), true, ip);
    }
    assert.equal(isPrivateIp('8.8.8.8'), false);
    assert.equal(isPrivateIp('2606:4700:4700::1111'), false);
});

test('API: ссылки добавляются, внешний плеер работает только вручную и не идёт в расписание', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        await login(agent);

        const vk = await agent.post('/api/admin/media/link').send({
            url: 'https://vk.com/video-123_456',
            title: 'ВК фильм'
        });
        assert.equal(vk.status, 201);
        assert.equal(vk.body.sourceType, 'vk');
        assert.equal(vk.body.item.status, 'queued');
        assert.equal(vk.body.item.sourceType, 'vk');

        const rutube = await agent.post('/api/admin/media/link').send({
            url: 'https://rutube.ru/video/abcdef123456/',
            title: 'Rutube фильм'
        });
        assert.equal(rutube.status, 201);
        assert.equal(rutube.body.sourceType, 'rutube');
        assert.equal(rutube.body.item.status, 'queued');

        const allohaUrl = 'https://Anabiosis-as.standoffyc.com/?token_movie=aa6a094562c19bb8a423f949658f19&token=fdWwRaoDOtQZi7q0U1aPCpJhLrzLKV';
        const alloha = await agent.post('/api/admin/media/link').send({
            url: allohaUrl,
            title: 'Клаус'
        });
        assert.equal(alloha.status, 201);
        assert.equal(alloha.body.sourceType, 'alloha');
        assert.equal(alloha.body.item.status, 'ready');
        assert.equal(alloha.body.item.external.provider, 'alloha');
        assert.equal(alloha.body.item.external.control, 'manual');
        assert.equal(alloha.body.item.external.synced, false);
        assert.equal(alloha.body.item.external.scheduleAllowed, false);

        const iframe = await agent.post('/api/admin/media/link').send({
            url: '<iframe src="https://player.example.com/embed/123"></iframe>',
            title: 'Ручной плеер'
        });
        assert.equal(iframe.status, 201);
        assert.equal(iframe.body.sourceType, 'iframe');
        assert.equal(iframe.body.item.status, 'ready');
        assert.equal(iframe.body.item.external.control, 'manual');
        assert.equal(iframe.body.item.external.scheduleAllowed, false);

        const allohaId = alloha.body.item.id;
        const iframeId = iframe.body.item.id;

        const claimed = claimNext(runtime.db);
        assert.equal(claimed.id, vk.body.item.id);
        assert.equal(claimed.source_type, 'vk');
        assert.equal(claimed.status, 'processing');

        const screening = await agent.post('/api/admin/screenings').send({
            mediaId: allohaId,
            startsAtLocal: '2026-12-31T20:00'
        });
        assert.equal(screening.status, 409);
        assert.equal(screening.body.error.code, 'SOURCE_MANUAL_ONLY');

        const queue = await agent.post('/api/admin/queue').send({ mediaId: iframeId });
        assert.equal(queue.status, 409);
        assert.equal(queue.body.error.code, 'SOURCE_MANUAL_ONLY');

        const started = await agent.post('/api/admin/playback/start').send({ mediaId: iframeId });
        assert.equal(started.status, 200);
        assert.equal(started.body.playback.active, true);
        assert.equal(started.body.playback.durationSec, 0);
        assert.equal(started.body.playback.media.external.control, 'manual');
        assert.equal(started.body.playback.media.external.playerUrl, 'https://player.example.com/embed/123');
        assert.equal(started.body.playback.media.streamUrl, null);

        const publicState = await request(runtime.app).get('/api/public/state');
        assert.equal(publicState.status, 200);
        assert.equal(publicState.body.playback.media.external.playerUrl, 'https://player.example.com/embed/123');

        const pause = await agent.post('/api/admin/playback/pause');
        assert.equal(pause.status, 409);
        assert.equal(pause.body.error.code, 'SOURCE_MANUAL_ONLY');
        const seek = await agent.post('/api/admin/playback/seek').send({ positionSec: 10 });
        assert.equal(seek.status, 409);
        const resume = await agent.post('/api/admin/playback/resume');
        assert.equal(resume.status, 409);

        assert.equal(runtime.playback.tick(Date.now() + 60 * 60 * 1000), false);
        assert.equal(runtime.playback.getSnapshot().active, true);

        const ended = await agent.post('/api/admin/playback/end');
        assert.equal(ended.status, 200);
        assert.equal(ended.body.playback.active, false);

        runtime.db.prepare("UPDATE media SET status = 'ready', duration_sec = 100 WHERE id = ?").run(vk.body.item.id);
        const native = runtime.playback.start({ mediaId: vk.body.item.id });
        assert.equal(native.durationSec, 100);
        assert.equal(runtime.playback.pause().isPlaying, false);
        assert.equal(runtime.playback.seek(25).positionSec, 25);
        assert.equal(runtime.playback.resume().isPlaying, true);
        runtime.playback.finish();
    } finally {
        await runtime.cleanup();
    }
});

test('БД: старая таблица media пересобирается, принимает новые источники и сохраняет ссылки', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itd-cinema-media-migrate-'));
    const dbPath = path.join(dir, 'old.sqlite');
    let db = null;
    try {
        const raw = new Database(dbPath);
        raw.pragma('foreign_keys = ON');
        raw.exec(`
            CREATE TABLE media (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'youtube')),
                status TEXT NOT NULL DEFAULT 'queued',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE screenings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
                starts_at INTEGER,
                status TEXT NOT NULL DEFAULT 'scheduled',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT INTO media (title, source_type, status, created_at, updated_at)
                VALUES ('Старый фильм', 'upload', 'ready', 1, 1);
            INSERT INTO screenings (media_id, starts_at, status, created_at, updated_at)
                VALUES (1, 1000, 'scheduled', 1, 1);
        `);
        raw.close();

        db = openDb(dbPath);
        const mediaSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'media'").get().sql;
        assert.match(mediaSql, /'vk'/);
        assert.match(mediaSql, /'alloha'/);
        assert.match(mediaSql, /'iframe'/);
        assert.ok(db.prepare('PRAGMA table_info(media)').all().some((c) => c.name === 'source_meta_json'));
        assert.equal(db.prepare('SELECT title FROM media WHERE id = 1').get().title, 'Старый фильм');
        assert.equal(db.prepare('SELECT media_id FROM screenings WHERE id = 1').get().media_id, 1);
        assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);

        const info = db
            .prepare(
                `INSERT INTO media
                    (title, title_auto, description, genre, kind, source_type, source_url, source_meta_json,
                     status, progress, created_at, updated_at)
                 VALUES ('Новый', 0, '', '', 'movie', 'vk', 'https://vk.com/video1_2', '{}', 'queued', 0, 1, 1)`
            )
            .run();
        assert.ok(Number(info.lastInsertRowid) > 1);
        db.close();
        db = null;
    } finally {
        if (db && db.open) db.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
});

test('Интерфейс: у зрителя нет паузы и перемотки, внешний iframe закрыт от кликов', () => {
    assert.doesNotMatch(indexSource, /local-pause-overlay|local-resume-btn|play-pause-btn/);
    assert.doesNotMatch(viewerSource, /localPaused|pauseLocalPlayback|resumeLocalPlayback|resetLocalPause/);
    assert.doesNotMatch(styleSource, /local-pause|icon-pause|data-paused/);
    assert.match(indexSource, /id="volume-btn"/);
    assert.match(indexSource, /id="fullscreen-btn"/);

    assert.match(indexSource, /id="external-player"/);
    assert.match(indexSource, /id="external-frame"[^>]*sandbox="allow-scripts allow-same-origin allow-presentation"/);
    assert.match(indexSource, /id="external-frame"[^>]*referrerpolicy="no-referrer"/);
    assert.match(indexSource, /id="external-blocker"/);
    assert.match(styleSource, /\.external-frame\s*\{[^}]*pointer-events:\s*none/s);
    assert.match(styleSource, /\.external-blocker\s*\{[^}]*z-index:\s*1/s);
    assert.match(viewerSource, /function mountExternalPlayer\(\)/);
    assert.match(viewerSource, /externalFrame\.setAttribute\('sandbox', 'allow-scripts allow-same-origin allow-presentation'\)/);
    assert.match(renderSource, /"frame-src 'self' https:"/);
});

test('Админка: форма ссылки, ручной режим и предупреждения подключены', () => {
    assert.match(adminHtml, /id="youtube-form"/);
    assert.match(adminHtml, /Добавить видео по ссылке/);
    assert.match(adminHtml, /id="live-manual-note"/);
    assert.match(adminHtml, /Внешний плеер в ручном режиме/);
    assert.match(adminJs, /'\/api\/admin\/media\/link'/);
    assert.match(adminJs, /function isScheduleMedia\(item\)/);
    assert.match(adminJs, /Внешний плеер добавлен/);
    assert.match(adminJs, /Ручной запуск · без синхронизации и автозавершения/);
});
