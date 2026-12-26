'use strict';

const http = require('http');

function pageHtml() {
    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>ИТД Кодер — помощник кодирования</title>
<style>
    :root { color-scheme: dark; --bg:#111418; --panel:#1a1f26; --border:#2c3540; --text:#eef2f6; --muted:#9aa7b5; --accent:#0a84ff; --ok:#32d74b; --warn:#ffd60a; --err:#ff453a; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
    main { max-width: 860px; margin: 0 auto; padding: 24px 16px 48px; display:flex; flex-direction:column; gap:16px; }
    h1 { margin:0; font-size:22px; }
    h2 { margin:0 0 10px; font-size:16px; }
    .card { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:16px; }
    .row { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
    .grow { flex:1 1 220px; }
    label { display:flex; flex-direction:column; gap:6px; font-size:13px; color:var(--muted); }
    input { width:100%; padding:10px 12px; border-radius:10px; border:1px solid var(--border); background:#0d1117; color:var(--text); font-size:14px; }
    button { border:0; border-radius:10px; padding:10px 14px; font-size:14px; font-weight:600; cursor:pointer; background:#2b3440; color:var(--text); }
    button.primary { background:var(--accent); color:#fff; }
    button.danger { background:#5a1e1e; color:#ffb4ae; }
    button:disabled { opacity:.55; cursor:default; }
    .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; background:#2b3440; }
    .badge.ok { background:rgba(50,215,75,.16); color:var(--ok); }
    .badge.warn { background:rgba(255,214,10,.16); color:var(--warn); }
    .badge.err { background:rgba(255,69,58,.16); color:var(--err); }
    .muted { color:var(--muted); font-size:13px; }
    .progress { height:10px; background:#0d1117; border-radius:999px; overflow:hidden; border:1px solid var(--border); }
    .progress > div { height:100%; width:0; background:var(--accent); transition:width .3s; }
    .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:10px; }
    .kv { background:#12171d; border:1px solid var(--border); border-radius:10px; padding:10px; font-size:13px; }
    .kv b { display:block; font-size:12px; color:var(--muted); margin-bottom:4px; font-weight:500; }
    .log { max-height:220px; overflow:auto; font-family: ui-monospace, Consolas, monospace; font-size:12px; background:#0d1117; border:1px solid var(--border); border-radius:10px; padding:10px; white-space:pre-wrap; }
    .error { color:var(--err); font-size:13px; }
    .hidden { display:none; }
</style>
</head>
<body>
<main>
    <div>
        <h1>ИТД Кодер <span class="badge" id="version"></span></h1>
        <p class="muted">Помощник кодирования фильмов для VPS. Окно можно свернуть — панель работает локально.</p>
    </div>

    <section class="card" id="pair-card">
        <h2>Подключение к серверу</h2>
        <p class="muted">В админке откройте «Настройки» → «Кодирование на внешних компьютерах», нажмите «Подключить компьютер» и введите код сюда.</p>
        <div class="row">
            <label class="grow">Адрес VPS
                <input id="server-url" type="url" placeholder="https://185.72.147.26.sslip.io:8443">
            </label>
            <label class="grow">Имя компьютера
                <input id="encoder-name" type="text" maxlength="80" placeholder="Мой ПК">
            </label>
            <label class="grow">Код подключения
                <input id="pair-code" type="text" maxlength="32" placeholder="ABCD-EFGH" autocomplete="off">
            </label>
        </div>
        <div class="row" style="margin-top:12px">
            <button class="primary" id="pair-btn" type="button">Подключить</button>
            <span class="error" id="pair-error"></span>
        </div>
    </section>

    <section class="card" id="status-card">
        <div class="row" style="justify-content:space-between">
            <h2 style="margin:0">Состояние</h2>
            <span class="badge" id="status-badge">—</span>
        </div>
        <div class="grid" style="margin-top:12px">
            <div class="kv"><b>Сервер</b><span id="kv-server">—</span></div>
            <div class="kv"><b>Компьютер</b><span id="kv-name">—</span></div>
            <div class="kv"><b>Связь</b><span id="kv-connected">—</span></div>
            <div class="kv"><b>Разрешение сервера</b><span id="kv-allowed">—</span></div>
        </div>
        <div id="job-block" class="hidden" style="margin-top:14px">
            <div class="row" style="justify-content:space-between">
                <strong id="job-title"></strong>
                <span class="muted" id="job-meta"></span>
            </div>
            <div class="progress" style="margin-top:8px"><div id="job-progress"></div></div>
            <div class="muted" id="job-progress-text" style="margin-top:6px"></div>
        </div>
        <p class="error" id="last-error"></p>
        <div class="row" style="margin-top:12px">
            <button class="primary" id="toggle-btn" type="button">Включить</button>
            <button id="refresh-btn" type="button">Проверить снова</button>
            <button class="danger" id="unpair-btn" type="button">Отвязать компьютер</button>
        </div>
    </section>

    <section class="card">
        <h2>Диагностика</h2>
        <div class="grid">
            <div class="kv"><b>ffmpeg</b><span id="diag-ffmpeg">—</span></div>
            <div class="kv"><b>Кодеки</b><span id="diag-encoders">—</span></div>
            <div class="kv"><b>Связь с VPS</b><span id="diag-server">—</span></div>
            <div class="kv"><b>Папка заданий</b><span id="diag-work" style="word-break:break-all">—</span></div>
        </div>
    </section>

    <section class="card">
        <h2>Журнал</h2>
        <div class="log" id="logs"></div>
    </section>
</main>
<script>
(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    let current = null;
    const headers = { 'Content-Type': 'application/json', 'X-ITD-Helper': '1' };

    async function post(path, body) {
        const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body || {}) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('Ошибка ' + res.status));
        return data;
    }

    function fmtBytes(bytes) {
        if (!Number.isFinite(Number(bytes))) return '—';
        const n = Number(bytes);
        if (n < 1024 * 1024) return Math.round(n / 1024) + ' КБ';
        if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' МБ';
        return (n / 1024 / 1024 / 1024).toFixed(2) + ' ГБ';
    }

    function fmtTime(sec) {
        if (!Number.isFinite(Number(sec))) return '';
        const s = Math.max(0, Math.round(Number(sec)));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return m > 0 ? m + ' мин ' + r + ' с' : r + ' с';
    }

    function render(state) {
        current = state;
        $('version').textContent = 'v' + state.version;
        $('kv-server').textContent = state.serverUrl || 'не задан';
        $('kv-name').textContent = state.name || '—';
        $('kv-connected').textContent = state.connected ? 'онлайн' : (state.paired ? 'нет связи' : 'не подключён');
        $('kv-connected').className = state.connected ? 'ok' : '';
        $('kv-allowed').textContent = state.server && state.server.allowed ? 'включено' : 'выключено';
        const badge = $('status-badge');
        let label = 'Не подключён';
        let cls = 'warn';
        if (state.paused) { label = 'Пауза'; cls = 'warn'; }
        else if (state.status === 'encoding' && state.job) { label = 'Кодирует'; cls = 'ok'; }
        else if (state.paired && state.connected) { label = 'Готов помогать'; cls = 'ok'; }
        else if (state.paired) { label = 'Нет связи'; cls = 'err'; }
        badge.textContent = label;
        badge.className = 'badge ' + cls;

        $('pair-card').classList.toggle('hidden', Boolean(state.paired));
        $('kv-server').textContent = state.serverUrl || 'не задан';
        if (!$('server-url').value && state.serverUrl) $('server-url').value = state.serverUrl;
        if (!$('encoder-name').value && state.name) $('encoder-name').value = state.name;

        const job = state.job;
        const jobBlock = $('job-block');
        if (job) {
            jobBlock.classList.remove('hidden');
            $('job-title').textContent = 'Задание #' + job.id + ': ' + (job.title || '');
            const phase = job.phase === 'download' ? 'Скачивание исходника' : job.phase === 'upload' ? 'Загрузка результата' : 'Кодирование';
            $('job-meta').textContent = phase;
            $('job-progress').style.width = Math.max(0, Math.min(100, Number(job.progress) || 0)) + '%';
            const extra = [];
            if (job.speed) extra.push(job.speed.toFixed(2) + 'x');
            if (job.etaSec) extra.push('осталось ~' + fmtTime(job.etaSec));
            $('job-progress-text').textContent = Math.round(Number(job.progress) || 0) + '%' + (extra.length ? ' · ' + extra.join(' · ') : '');
        } else {
            jobBlock.classList.add('hidden');
        }
        $('last-error').textContent = state.lastError || '';
        $('last-error').classList.toggle('hidden', !state.lastError);
        const toggle = $('toggle-btn');
        toggle.textContent = state.paused ? 'Включить' : 'Поставить на паузу';
        toggle.disabled = !state.paired;
        $('unpair-btn').disabled = !state.paired;

        const diag = state.diagnostics || {};
        $('diag-ffmpeg').textContent = diag.tools && diag.tools.ok ? diag.tools.ffmpeg : (diag.tools && diag.tools.error) || 'не проверено';
        $('diag-encoders').textContent = diag.encoders ? ((diag.encoders.libx264 ? 'H.264 ✓' : 'H.264 ✗') + ' · ' + (diag.encoders.aac ? 'AAC ✓' : 'AAC ✗')) : 'не проверено';
        $('diag-server').textContent = diag.serverOk ? 'VPS отвечает' : 'нет ответа / не проверено';
        $('diag-work').textContent = state.workDir || '—';
        $('logs').textContent = (state.logs || []).map((e) => {
            const time = new Date(e.time).toLocaleTimeString('ru-RU');
            return '[' + time + '] ' + e.message;
        }).join('\\n') || 'Пока пусто';
    }

    async function refresh() {
        try {
            const res = await fetch('/status', { cache: 'no-store' });
            if (res.ok) render(await res.json());
        } catch (err) {
            // ignore transient panel errors
        }
    }

    $('pair-btn').addEventListener('click', async () => {
        const err = $('pair-error');
        err.textContent = '';
        const btn = $('pair-btn');
        btn.disabled = true;
        try {
            await post('/pair', {
                serverUrl: $('server-url').value.trim(),
                name: $('encoder-name').value.trim(),
                code: $('pair-code').value.trim()
            });
            $('pair-code').value = '';
            await refresh();
        } catch (e) {
            err.textContent = e.message || String(e);
        } finally {
            btn.disabled = false;
        }
    });

    $('toggle-btn').addEventListener('click', async () => {
        if (!current) return;
        try {
            await post('/toggle', { paused: !current.paused });
            await refresh();
        } catch (e) {
            $('last-error').textContent = e.message || String(e);
        }
    });

    $('refresh-btn').addEventListener('click', async () => {
        try {
            await post('/refresh', {});
            await refresh();
        } catch (e) {
            $('last-error').textContent = e.message || String(e);
        }
    });

    $('unpair-btn').addEventListener('click', async () => {
        if (!confirm('Отвязать этот компьютер от сервера? Для продолжения понадобится новый код из админки.')) return;
        try {
            await post('/unpair', {});
            await refresh();
        } catch (e) {
            $('last-error').textContent = e.message || String(e);
        }
    });

    refresh();
    setInterval(refresh, 2000);
})();
</script>
</body>
</html>`;
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > 64 * 1024) {
                reject(new Error('Слишком большой запрос'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (!chunks.length) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
                reject(new Error('Некорректный JSON'));
            }
        });
        req.on('error', reject);
    });
}

function sendJson(res, status, data) {
    const body = Buffer.from(JSON.stringify(data), 'utf8');
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store'
    });
    res.end(body);
}

function startPanel({ controller }) {
    const port = controller.config.panelPort || 4780;
    const server = http.createServer(async (req, res) => {
        const method = req.method || 'GET';
        let pathname = '/';
        try {
            pathname = new URL(req.url || '/', `http://127.0.0.1:${port}`).pathname;
        } catch {
            sendJson(res, 400, { error: 'Некорректный запрос' });
            return;
        }
        if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
            const body = Buffer.from(pageHtml(), 'utf8');
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Length': body.length,
                'Cache-Control': 'no-store'
            });
            res.end(body);
            return;
        }
        if (method === 'GET' && pathname === '/status') {
            sendJson(res, 200, controller.getPublicState());
            return;
        }
        if (method === 'POST') {
            const origin = req.headers.origin;
            const allowedOrigins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
            if (origin && !allowedOrigins.includes(origin)) {
                sendJson(res, 403, { error: 'Запрос с чужого сайта запрещён' });
                return;
            }
            if (req.headers['x-itd-helper'] !== '1') {
                sendJson(res, 403, { error: 'Нет локального заголовка помощника' });
                return;
            }
            try {
                const body = await readJsonBody(req);
                if (pathname === '/pair') {
                    await controller.pair({
                        serverUrl: body.serverUrl,
                        code: body.code,
                        name: body.name
                    });
                    controller.refreshDiagnostics().catch(() => {});
                    sendJson(res, 200, controller.getPublicState());
                    return;
                }
                if (pathname === '/toggle') {
                    controller.setPaused(Boolean(body.paused));
                    sendJson(res, 200, controller.getPublicState());
                    return;
                }
                if (pathname === '/refresh') {
                    await controller.refreshDiagnostics();
                    sendJson(res, 200, controller.getPublicState());
                    return;
                }
                if (pathname === '/unpair') {
                    controller.unpair();
                    sendJson(res, 200, controller.getPublicState());
                    return;
                }
                sendJson(res, 404, { error: 'Метод не найден' });
            } catch (err) {
                sendJson(res, 400, { error: String((err && err.message) || err || 'Ошибка') });
            }
            return;
        }
        sendJson(res, 405, { error: 'Метод не поддерживается' });
    });
    server.on('error', (err) => {
        controller.log(`Не удалось запустить локальную панель на порту ${port}: ${err.message}`, 'error');
    });
    server.listen(port, '127.0.0.1', () => {
        controller.log(`Локальная панель: http://127.0.0.1:${port}`);
    });
    return server;
}

module.exports = { startPanel };
