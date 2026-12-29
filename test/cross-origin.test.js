const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { ADMIN_PASSWORD, makeRuntime, insertMedia, insertScreening } = require('./helpers');

const RENDER_ORIGIN = 'https://itd-cinema.onrender.com';
const PAGES_ORIGIN = 'https://thebreakhikita.github.io';
const VPS_ORIGIN = 'https://185.72.147.26.sslip.io:8443';
const LEGACY_VPS_ORIGIN = 'https://185.72.147.26.sslip.io';

const SPLIT_ENV = {
    PUBLIC_ORIGIN: RENDER_ORIGIN,
    SELF_ORIGIN: VPS_ORIGIN,
    CORS_ORIGINS: `${RENDER_ORIGIN},${LEGACY_VPS_ORIGIN},${PAGES_ORIGIN}`,
    COOKIE_SAMESITE: 'none'
};

function connectSocket(url, options = {}) {
    return new Promise((resolve, reject) => {
        const socket = ioClient(url, {
            transports: ['websocket'],
            reconnection: false,
            forceNew: true,
            ...options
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

function getFreePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

function httpGet(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () =>
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks).toString('utf8')
                })
            );
        });
        req.on('error', reject);
        req.setTimeout(5000, () => req.destroy(new Error('HTTP timeout')));
    });
}

async function waitForHttp(url, timeoutMs = 8000) {
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < timeoutMs) {
        try {
            return await httpGet(url);
        } catch (err) {
            lastError = err;
            await new Promise((resolve) => setTimeout(resolve, 120));
        }
    }
    throw lastError || new Error('Сервер не запустился');
}

test('Разделение Render+VPS: вход по Bearer-токену, CORS и Origin', async () => {
    const runtime = await makeRuntime(SPLIT_ENV);
    try {
        const loginRes = await request(runtime.app)
            .post('/api/admin/login')
            .set('Origin', RENDER_ORIGIN)
            .send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(loginRes.status, 200);
        assert.equal(typeof loginRes.body.token, 'string');
        assert.ok(loginRes.body.token.length >= 32);
        assert.equal(loginRes.headers['access-control-allow-origin'], RENDER_ORIGIN);
        assert.equal(loginRes.headers['access-control-allow-credentials'], 'true');
        const setCookie = String(loginRes.headers['set-cookie']);
        assert.match(setCookie, /SameSite=None/i);
        assert.match(setCookie, /Secure/i);

        const token = loginRes.body.token;
        assert.equal((await request(runtime.app).get('/api/admin/state')).status, 401);
        const bearerState = await request(runtime.app)
            .get('/api/admin/state')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(bearerState.status, 200);
        assert.equal(bearerState.body.admin.username, 'admin');

        const preflight = await request(runtime.app)
            .options('/api/admin/media/upload/init')
            .set('Origin', RENDER_ORIGIN)
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'authorization,content-type');
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers['access-control-allow-origin'], RENDER_ORIGIN);
        assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
        assert.match(String(preflight.headers['access-control-allow-headers']), /authorization/i);

        const evilState = await request(runtime.app)
            .get('/api/public/state')
            .set('Origin', 'https://evil.example');
        assert.equal(evilState.status, 200);
        assert.equal(evilState.headers['access-control-allow-origin'], undefined);

        const vpsState = await request(runtime.app)
            .get('/api/public/state')
            .set('Origin', VPS_ORIGIN);
        assert.equal(vpsState.status, 200);
        assert.equal(vpsState.headers['access-control-allow-origin'], VPS_ORIGIN);

        const legacyVpsState = await request(runtime.app)
            .get('/api/public/state')
            .set('Origin', LEGACY_VPS_ORIGIN);
        assert.equal(legacyVpsState.status, 200);
        assert.equal(legacyVpsState.headers['access-control-allow-origin'], LEGACY_VPS_ORIGIN);

        const pagesState = await request(runtime.app)
            .get('/api/public/state')
            .set('Origin', PAGES_ORIGIN);
        assert.equal(pagesState.status, 200);
        assert.equal(pagesState.headers['access-control-allow-origin'], PAGES_ORIGIN);

        const pagesLogin = await request(runtime.app)
            .post('/api/admin/login')
            .set('Origin', PAGES_ORIGIN)
            .send({ username: 'admin', password: ADMIN_PASSWORD });
        assert.equal(pagesLogin.status, 200);
        assert.equal(pagesLogin.headers['access-control-allow-origin'], PAGES_ORIGIN);
        assert.equal(typeof pagesLogin.body.token, 'string');

        const pagesPreflight = await request(runtime.app)
            .options('/api/admin/media/upload/init')
            .set('Origin', PAGES_ORIGIN)
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'authorization,content-type');
        assert.equal(pagesPreflight.status, 204);
        assert.equal(pagesPreflight.headers['access-control-allow-origin'], PAGES_ORIGIN);
        assert.equal(pagesPreflight.headers['access-control-allow-credentials'], 'true');
        assert.match(String(pagesPreflight.headers['access-control-allow-headers']), /authorization/i);

        const configRes = await request(runtime.app).get('/config.js');
        assert.equal(configRes.status, 200);
        assert.match(configRes.text, /https:\/\/185\.72\.147\.26\.sslip\.io:8443/);

        const allowedPatch = await request(runtime.app)
            .patch('/api/admin/settings')
            .set('Origin', RENDER_ORIGIN)
            .set('Authorization', `Bearer ${token}`)
            .send({ chatEnabled: false });
        assert.equal(allowedPatch.status, 200);

        const badOrigin = await request(runtime.app)
            .patch('/api/admin/settings')
            .set('Origin', 'https://evil.example')
            .set('Authorization', `Bearer ${token}`)
            .send({ chatEnabled: true });
        assert.equal(badOrigin.status, 403);
        assert.equal(badOrigin.body.error.code, 'BAD_ORIGIN');

        const logout = await request(runtime.app)
            .post('/api/admin/logout')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(logout.status, 200);
        const afterLogout = await request(runtime.app)
            .get('/api/admin/state')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(afterLogout.status, 401);
    } finally {
        await runtime.cleanup();
    }
});

test('Разделение Render+VPS: Socket.IO принимает Origin GitHub Pages', async () => {
    const runtime = await makeRuntime(SPLIT_ENV);
    const clients = [];
    try {
        await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
        const { port } = runtime.server.address();
        const url = `http://127.0.0.1:${port}`;

        const pages = await connectSocket(url, { extraHeaders: { Origin: PAGES_ORIGIN } });
        clients.push(pages);
        assert.equal(pages.connected, true);

        await assert.rejects(connectSocket(url, { extraHeaders: { Origin: 'https://evil.example' } }));
    } finally {
        for (const client of clients) {
            try {
                client.close();
            } catch {
                // ignore
            }
        }
        await runtime.cleanup();
    }
});

test('Разделение Render+VPS: ссылки на видео и постеры абсолютные от SELF_ORIGIN', async () => {
    const runtime = await makeRuntime(SPLIT_ENV);
    try {
        const mediaId = insertMedia(runtime.db, { poster_file: `${1}/poster.jpg` });
        const mediaItem = runtime.media.getMedia(mediaId);
        assert.equal(
            mediaItem.playbackUrl,
            `${VPS_ORIGIN}/media/${mediaId}/playback.mp4?v=${mediaItem.updatedAt}`
        );
        assert.equal(mediaItem.posterUrl, `${VPS_ORIGIN}/media/${mediaId}/poster.jpg?v=${mediaItem.updatedAt}`);

        runtime.playback.start({ mediaId });
        const pub = await request(runtime.app).get('/api/public/state');
        assert.equal(pub.status, 200);
        assert.ok(pub.body.playback.media.streamUrl.startsWith(`${VPS_ORIGIN}/media/${mediaId}/playback.mp4`));
        assert.ok(pub.body.playback.media.posterUrl.startsWith(`${VPS_ORIGIN}/media/${mediaId}/poster.jpg`));

        const screeningId = insertScreening(runtime.db, mediaId, Date.now() + 60 * 60 * 1000);
        const list = runtime.screenings.listPublic();
        const item = list.find((s) => s.id === screeningId);
        assert.ok(item);
        assert.ok(item.posterUrl.startsWith(`${VPS_ORIGIN}/media/${mediaId}/poster.jpg`));
    } finally {
        await runtime.cleanup();
    }
});

test('render.js: старый ITD_API_BASE без порта переводится на 8443', async () => {
    const port = await getFreePort();
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'render.js')], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ITD_API_BASE: LEGACY_VPS_ORIGIN },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
        const base = `http://127.0.0.1:${port}`;
        const health = await waitForHttp(`${base}/healthz`);
        assert.equal(health.status, 200);
        assert.equal(JSON.parse(health.body).apiBase, VPS_ORIGIN);

        const config = await httpGet(`${base}/config.js`);
        assert.equal(config.status, 200);
        assert.match(config.body, /https:\/\/185\.72\.147\.26\.sslip\.io:8443/);
        assert.doesNotMatch(config.body, /apiBase":"https:\/\/185\.72\.147\.26\.sslip\.io"/);
    } finally {
        child.kill();
        await new Promise((resolve) => {
            child.once('exit', resolve);
            setTimeout(() => {
                try {
                    child.kill('SIGKILL');
                } catch {
                    // ignore
                }
                resolve();
            }, 2000);
        });
    }
});

test('render.js: статика, /config.js, CSP и healthz без зависимостей', async () => {
    const port = await getFreePort();
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'render.js')], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ITD_API_BASE: VPS_ORIGIN },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
        const base = `http://127.0.0.1:${port}`;
        const health = await waitForHttp(`${base}/healthz`);
        assert.equal(health.status, 200);
        assert.equal(JSON.parse(health.body).ok, true);

        const config = await httpGet(`${base}/config.js`);
        assert.equal(config.status, 200);
        assert.match(config.body, /window\.ITD_CONFIG/);
        assert.match(config.body, new RegExp(VPS_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

        const index = await httpGet(`${base}/`);
        assert.equal(index.status, 200);
        assert.match(index.body, /ИТД Cinema/);
        assert.match(String(index.headers['content-security-policy']), /connect-src 'self' ws: wss:/);
        assert.match(String(index.headers['content-security-policy']), /img-src [^;]*blob:/);
        assert.ok(String(index.headers['content-security-policy']).includes(VPS_ORIGIN));

        const admin = await httpGet(`${base}/admin`);
        assert.equal(admin.status, 200);
        assert.match(admin.body, /Админ-панель/);
        assert.equal(admin.headers['cache-control'], 'no-store');

        const schedule = await httpGet(`${base}/schedule`);
        assert.equal(schedule.status, 200);
        assert.match(schedule.body, /Афиша сеансов/);

        const queue = await httpGet(`${base}/queue`);
        assert.equal(queue.status, 200);
        assert.match(queue.body, /Очередь в зал/);
        assert.equal(queue.headers['cache-control'], 'no-store');

        const socketClient = await httpGet(`${base}/js/socket.io.min.js`);
        assert.equal(socketClient.status, 200);
        assert.ok(socketClient.body.length > 1000);

        const missing = await httpGet(`${base}/no-such-file.js`);
        assert.equal(missing.status, 404);
    } finally {
        child.kill();
        await new Promise((resolve) => {
            child.once('exit', resolve);
            setTimeout(() => {
                try {
                    child.kill('SIGKILL');
                } catch {
                    // ignore
                }
                resolve();
            }, 2000);
        });
    }
});
