#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_API_BASE = 'https://185.72.147.26.sslip.io:8443';
const LEGACY_API_BASE = 'https://185.72.147.26.sslip.io';

function normalizeApiBase(value) {
    const base = String(value || '').trim().replace(/\/+$/, '');
    if (base === LEGACY_API_BASE) return DEFAULT_API_BASE;
    return base;
}

const API_BASE = normalizeApiBase(process.env.ITD_API_BASE || DEFAULT_API_BASE);

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.ico': 'image/x-icon',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2'
};

function parseApiOrigins() {
    if (!API_BASE) return { http: '', ws: '' };
    try {
        const url = new URL(API_BASE);
        const ws = `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`;
        return { http: url.origin, ws };
    } catch {
        return { http: '', ws: '' };
    }
}

function buildCsp() {
    const origins = parseApiOrigins();
    const media = ["'self'"];
    const img = ["'self'", 'data:', 'blob:'];
    const connect = ["'self'", 'ws:', 'wss:'];
    if (origins.http) {
        media.push(origins.http);
        img.push(origins.http);
        connect.push(origins.http, origins.ws);
    }
    const directives = [
        "default-src 'self'",
        "script-src 'self'",
        "script-src-attr 'none'",
        "style-src 'self' 'unsafe-inline'",
        `img-src ${img.join(' ')}`,
        `media-src ${media.join(' ')}`,
        "frame-src 'self' https:",
        `connect-src ${connect.join(' ')}`,
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'"
    ];
    return directives.join('; ');
}

const CSP = buildCsp();

function baseHeaders(extra = {}) {
    return {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': CSP,
        ...extra
    };
}

function send(res, status, headers, body, method) {
    const payload = body === undefined || body === null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(status, {
        ...baseHeaders(),
        'Content-Length': payload.length,
        ...headers
    });
    if (method === 'HEAD') res.end();
    else res.end(payload);
}

function sendJson(res, status, data, method) {
    send(res, status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(data), method);
}

function sendFile(res, filePath, { cacheControl = 'no-cache', method = 'GET', contentType } = {}) {
    let stat;
    try {
        stat = fs.statSync(filePath);
    } catch {
        send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'Файл не найден', method);
        return;
    }
    if (!stat.isFile()) {
        send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'Файл не найден', method);
        return;
    }
    const type = contentType || MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    const headers = {
        'Content-Type': type,
        'Cache-Control': cacheControl
    };
    if (method === 'HEAD') {
        res.writeHead(200, { ...baseHeaders(), ...headers, 'Content-Length': stat.size });
        res.end();
        return;
    }
    res.writeHead(200, { ...baseHeaders(), ...headers, 'Content-Length': stat.size });
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
        try {
            res.destroy();
        } catch {
            // ignore
        }
    });
    stream.pipe(res);
}

function resolveStaticPath(pathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return null;
    }
    if (decoded.includes('\0')) return null;
    const normalized = path.posix.normalize(decoded);
    if (!normalized.startsWith('/') || normalized.includes('..')) return null;
    const target = path.resolve(PUBLIC_DIR, `.${normalized}`);
    const root = path.resolve(PUBLIC_DIR) + path.sep;
    if (target !== path.resolve(PUBLIC_DIR) && !target.startsWith(root)) return null;
    return target;
}

const server = http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (!['GET', 'HEAD'].includes(method)) {
        send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, 'Метод не поддерживается', method);
        return;
    }
    let pathname;
    try {
        pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
        send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Некорректный запрос', method);
        return;
    }

    if (pathname === '/healthz') {
        sendJson(res, 200, { ok: true, time: Date.now(), apiBase: API_BASE || null }, method);
        return;
    }
    if (pathname === '/config.js') {
        const body = `window.ITD_CONFIG = ${JSON.stringify({ apiBase: API_BASE })};\n`;
        send(
            res,
            200,
            {
                'Content-Type': 'application/javascript; charset=utf-8',
                'Cache-Control': 'no-store'
            },
            body,
            method
        );
        return;
    }
    if (pathname === '/' || pathname === '/index.html') {
        sendFile(res, path.join(PUBLIC_DIR, 'index.html'), { cacheControl: 'no-cache', method });
        return;
    }
    if (pathname === '/admin' || pathname === '/admin.html') {
        sendFile(res, path.join(PUBLIC_DIR, 'admin.html'), {
            cacheControl: 'no-store',
            method,
            contentType: 'text/html; charset=utf-8'
        });
        return;
    }
    if (pathname === '/schedule' || pathname === '/schedule.html') {
        sendFile(res, path.join(PUBLIC_DIR, 'schedule.html'), { cacheControl: 'no-cache', method });
        return;
    }
    if (pathname === '/queue' || pathname === '/queue.html') {
        sendFile(res, path.join(PUBLIC_DIR, 'queue.html'), {
            cacheControl: 'no-store',
            method,
            contentType: 'text/html; charset=utf-8'
        });
        return;
    }

    const target = resolveStaticPath(pathname);
    if (!target) {
        send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Некорректный путь', method);
        return;
    }
    const cacheControl = 'no-cache';
    sendFile(res, target, { cacheControl, method });
});

server.listen(PORT, HOST, () => {
    console.log(`ИТД Cinema (Render-фронтенд) запущен: http://${HOST}:${PORT}`);
    console.log(`Адрес API (ITD_API_BASE): ${API_BASE || 'не задан — запросы пойдут на этот же домен'}`);
});
