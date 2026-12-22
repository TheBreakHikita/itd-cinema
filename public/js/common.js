(function (global) {
    'use strict';

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    const CONFIG = window.ITD_CONFIG || {};
    const API_BASE = String(CONFIG.apiBase || '').replace(/\/+$/, '');
    const TOKEN_KEY = 'itd_admin_token';
    let adminToken = '';
    try {
        adminToken = localStorage.getItem(TOKEN_KEY) || '';
    } catch {
        adminToken = '';
    }

    function setAdminToken(token) {
        adminToken = token ? String(token) : '';
        try {
            if (adminToken) localStorage.setItem(TOKEN_KEY, adminToken);
            else localStorage.removeItem(TOKEN_KEY);
        } catch {
            // localStorage may be unavailable
        }
    }

    function getAdminToken() {
        return adminToken;
    }

    function apiUrl(path) {
        const value = String(path || '');
        if (/^https?:\/\//i.test(value)) return value;
        if (!API_BASE) return value;
        return `${API_BASE}${value.startsWith('/') ? value : `/${value}`}`;
    }

    function assetUrl(url) {
        const value = String(url || '');
        if (!value) return value;
        if (/^https?:\/\//i.test(value)) return value;
        return apiUrl(value);
    }

    function socketOptions(extra = {}) {
        return {
            autoConnect: false,
            reconnection: true,
            withCredentials: true,
            ...extra
        };
    }

    function socketIo() {
        return API_BASE ? io(API_BASE, socketOptions()) : io(socketOptions());
    }

    function showToast(message, type = 'info', timeout = 4500) {
        let container = document.getElementById('toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'toast-container';
            container.className = 'toast-container';
            container.setAttribute('aria-live', 'polite');
            document.body.appendChild(container);
        }
        const node = document.createElement('div');
        node.className = `toast toast-${type}`;
        node.textContent = message;
        container.appendChild(node);
        setTimeout(() => {
            node.classList.add('toast-hide');
            setTimeout(() => node.remove(), 250);
        }, timeout);
    }

    async function api(url, options = {}) {
        const opts = { credentials: 'include', ...options };
        opts.headers = { ...(options.headers || {}) };
        const isAdminCall = String(url || '').startsWith('/api/admin');
        if (isAdminCall && adminToken) {
            opts.headers.Authorization = `Bearer ${adminToken}`;
        }
        if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
            opts.headers['Content-Type'] = opts.headers['Content-Type'] || 'application/json';
            opts.body = JSON.stringify(opts.body);
        }
        let res;
        try {
            res = await fetch(apiUrl(url), opts);
        } catch (err) {
            const error = new Error('Нет связи с сервером. Проверьте подключение.');
            error.code = 'NETWORK';
            throw error;
        }
        let data = null;
        const text = await res.text();
        if (text) {
            try {
                data = JSON.parse(text);
            } catch {
                data = null;
            }
        }
        if (!res.ok) {
            const error = new Error((data && data.error && data.error.message) || `Ошибка ${res.status}`);
            error.status = res.status;
            error.code = data && data.error && data.error.code;
            error.details = data && data.error && data.error.details;
            throw error;
        }
        return data;
    }

    function formatRestrictionUntil(expiresAt, timezone) {
        if (!expiresAt) return 'бессрочно';
        return `до ${formatDateTime(expiresAt, timezone, { year: 'numeric' })}`;
    }

    function banDetailsFromError(err) {
        if (!err) return null;
        if (err.code === 'IP_BANNED') {
            return {
                reason: (err.details && err.details.reason) || err.reason || '',
                expiresAt: (err.details && err.details.expiresAt) || err.expiresAt || null,
                serverTimeMs: (err.details && err.details.serverTimeMs) || err.serverTimeMs || Date.now()
            };
        }
        return null;
    }

    function formatDuration(totalSeconds) {
        const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        const pad = (n) => String(n).padStart(2, '0');
        return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
    }

    function formatBytes(bytes) {
        const n = Number(bytes);
        if (!Number.isFinite(n) || n <= 0) return '—';
        const units = ['Б', 'КБ', 'МБ', 'ГБ'];
        let value = n;
        let i = 0;
        while (value >= 1024 && i < units.length - 1) {
            value /= 1024;
            i += 1;
        }
        return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
    }

    function safeTimeZone(tz) {
        try {
            new Intl.DateTimeFormat('ru-RU', { timeZone: tz }).format(new Date());
            return tz;
        } catch {
            return 'Europe/Moscow';
        }
    }

    function formatDateTime(ms, timezone, options = {}) {
        const tz = safeTimeZone(timezone);
        return new Intl.DateTimeFormat('ru-RU', {
            timeZone: tz,
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
            ...options
        }).format(new Date(ms));
    }

    function formatTime(ms, timezone) {
        return new Intl.DateTimeFormat('ru-RU', {
            timeZone: safeTimeZone(timezone),
            hour: '2-digit',
            minute: '2-digit'
        }).format(new Date(ms));
    }

    function formatDateKey(ms, timezone) {
        return new Intl.DateTimeFormat('sv-SE', {
            timeZone: safeTimeZone(timezone),
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date(ms));
    }

    function formatDateLabel(ms, timezone) {
        return new Intl.DateTimeFormat('ru-RU', {
            timeZone: safeTimeZone(timezone),
            weekday: 'long',
            day: 'numeric',
            month: 'long'
        }).format(new Date(ms));
    }

    function toLocalInput(ms, timezone) {
        if (!Number.isFinite(Number(ms))) return '';
        const formatted = new Intl.DateTimeFormat('sv-SE', {
            timeZone: safeTimeZone(timezone),
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }).format(new Date(Number(ms)));
        return formatted.replace(' ', 'T');
    }

    function createClock(socket) {
        let offset = 0;
        const samples = [];

        function median(values) {
            const sorted = values.slice().sort((a, b) => a - b);
            const mid = Math.floor(sorted.length / 2);
            return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        }

        function ping() {
            return new Promise((resolve) => {
                if (!socket.connected) return resolve(false);
                const sent = Date.now();
                let done = false;
                const timer = setTimeout(() => {
                    if (done) return;
                    done = true;
                    resolve(false);
                }, 2000);
                socket.emit('clock:sync', (res) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    const received = Date.now();
                    if (res && Number.isFinite(res.serverTime)) {
                        samples.push(res.serverTime - (sent + received) / 2);
                        if (samples.length > 5) samples.shift();
                        offset = median(samples);
                        resolve(true);
                    } else {
                        resolve(false);
                    }
                });
            });
        }

        async function sync() {
            samples.length = 0;
            for (let i = 0; i < 5; i += 1) {
                // eslint-disable-next-line no-await-in-loop
                const ok = await ping();
                if (!ok) break;
                // eslint-disable-next-line no-await-in-loop
                await new Promise((r) => setTimeout(r, 40));
            }
            return offset;
        }

        return {
            sync,
            now: () => Date.now() + offset,
            getOffset: () => offset
        };
    }

    function setText(id, text) {
        const node = typeof id === 'string' ? document.getElementById(id) : id;
        if (node) node.textContent = text;
    }

    const STATUS_LABELS = {
        queued: 'В очереди',
        processing: 'Обработка',
        ready: 'Готов',
        failed: 'Ошибка',
        scheduled: 'Запланирован',
        playing: 'Идёт сейчас',
        completed: 'Завершён',
        cancelled: 'Отменён',
        missed: 'Пропущен'
    };

    function statusLabel(status) {
        return STATUS_LABELS[status] || status;
    }

    function updateViewportVars() {
        const vv = window.visualViewport;
        if (!vv) return;
        document.documentElement.style.setProperty('--viewport-h', `${Math.round(vv.height)}px`);
        document.documentElement.style.setProperty('--viewport-top', `${Math.round(vv.offsetTop)}px`);
    }

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', updateViewportVars);
        window.visualViewport.addEventListener('scroll', updateViewportVars);
    }
    window.addEventListener('resize', updateViewportVars);
    window.addEventListener('orientationchange', () => setTimeout(updateViewportVars, 150));
    updateViewportVars();

    global.ITD = {
        $,
        $$,
        showToast,
        api,
        apiUrl,
        assetUrl,
        socketIo,
        socketOptions,
        setAdminToken,
        getAdminToken,
        API_BASE,
        formatDuration,
        formatBytes,
        formatDateTime,
        formatTime,
        formatDateKey,
        formatDateLabel,
        toLocalInput,
        createClock,
        setText,
        statusLabel,
        formatRestrictionUntil,
        banDetailsFromError
    };
})(window);
