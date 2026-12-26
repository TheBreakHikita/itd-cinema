const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { ADMIN_PASSWORD, makeRuntime } = require('./helpers');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('Снег: настройка snowEnabled по умолчанию включена и меняется через админку', async () => {
    const runtime = await makeRuntime();
    try {
        const agent = request.agent(runtime.app);
        const loginRes = await agent.post('/api/admin/login').send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(loginRes.status, 200);

        const adminState = await agent.get('/api/admin/state');
        assert.equal(adminState.status, 200);
        assert.equal(adminState.body.settings.snowEnabled, true);

        const pubDefault = await request(runtime.app).get('/api/public/state');
        assert.equal(pubDefault.status, 200);
        assert.equal(pubDefault.body.settings.snowEnabled, true);

        const off = await agent.patch('/api/admin/settings').send({ snowEnabled: false });
        assert.equal(off.status, 200);
        assert.equal(off.body.settings.snowEnabled, false);

        const pubOff = await request(runtime.app).get('/api/public/state');
        assert.equal(pubOff.status, 200);
        assert.equal(pubOff.body.settings.snowEnabled, false);

        const on = await agent.patch('/api/admin/settings').send({ snowEnabled: true });
        assert.equal(on.status, 200);
        assert.equal(on.body.settings.snowEnabled, true);

        const bad = await agent.patch('/api/admin/settings').send({ snowEnabled: 'maybe' });
        assert.equal(bad.status, 400);
    } finally {
        await runtime.cleanup();
    }
});

test('Снег: переключатель в админке и сохранение через форму', () => {
    const html = read('public/admin.html');
    const admin = read('public/js/admin.js');
    assert.match(html, /id="snow-enabled"/);
    assert.match(html, /Снег на сайте/);
    assert.match(admin, /const snowEnabled = \$\('#snow-enabled'\)/);
    assert.match(admin, /snowEnabled\.checked = s\.snowEnabled !== false/);
    assert.match(admin, /snowEnabled: snowEnabled \? snowEnabled\.checked : true/);
});

test('Снег: скрипт подключён на всех страницах, очередь подключает Socket.IO', () => {
    for (const page of ['index.html', 'admin.html', 'schedule.html', 'queue.html']) {
        const html = read(`public/${page}`);
        assert.match(html, /\/js\/snow\.js\?v=20261226-1/, `${page} должен подключать snow.js`);
    }
    assert.match(read('public/queue.html'), /\/js\/socket\.io\.min\.js/);
});

test('Снег: стили canvas не перехватывают клики и покрывают экран', () => {
    const css = read('public/style.css');
    assert.match(css, /\.snow-canvas\s*\{[^}]*position:\s*fixed/s);
    assert.match(css, /\.snow-canvas\s*\{[^}]*inset:\s*0/s);
    assert.match(css, /\.snow-canvas\s*\{[^}]*width:\s*100%/s);
    assert.match(css, /\.snow-canvas\s*\{[^}]*height:\s*100%/s);
    assert.match(css, /\.snow-canvas\s*\{[^}]*pointer-events:\s*none/s);
});

test('Снег: модуль рисует кружочки, слушает сеанс и настройки, адаптируется под размер экрана', () => {
    const snow = read('public/js/snow.js');
    assert.match(snow, /requestAnimationFrame/);
    assert.match(snow, /ctx\.arc\(/);
    assert.match(snow, /prefers-reduced-motion: reduce/);
    assert.match(snow, /playback:state/);
    assert.match(snow, /settings:updated/);
    assert.match(snow, /\/api\/public\/state/);
    assert.match(snow, /innerWidth/);
    assert.match(snow, /innerHeight/);
    assert.match(snow, /devicePixelRatio/);
    assert.match(snow, /addEventListener\('resize'/);
    assert.match(snow, /orientationchange/);
    assert.match(snow, /visualViewport/);
    assert.match(snow, /MIN_PARTICLES\s*=\s*30/);
    assert.match(snow, /MAX_PARTICLES\s*=\s*140/);
    assert.match(snow, /sessionActive/);
});
