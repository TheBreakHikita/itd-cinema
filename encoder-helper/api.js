'use strict';

const http = require('http');
const https = require('https');

function normalizeBaseUrl(value) {
    const raw = String(value || '').trim().replace(/\/+$/, '');
    if (!raw) throw new Error('Укажите адрес сервера, например https://185.72.147.26.sslip.io:8443');
    let url;
    try {
        url = new URL(raw);
    } catch {
        throw new Error('Некорректный адрес сервера');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Адрес сервера должен начинаться с http:// или https://');
    }
    return url.origin;
}

function buildUrl(baseUrl, requestPath) {
    const base = normalizeBaseUrl(baseUrl);
    return new URL(requestPath, `${base}/`);
}

function clientFor(url) {
    return url.protocol === 'https:' ? https : http;
}

function jsonRequest(baseUrl, method, requestPath, options = {}) {
    const {
        token = '',
        body = undefined,
        headers = {},
        timeoutMs = 20000,
        signal = null
    } = options;
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            const err = new Error('Запрос отменён');
            err.code = 'ABORTED';
            reject(err);
            return;
        }
        let url;
        try {
            url = buildUrl(baseUrl, requestPath);
        } catch (err) {
            reject(err);
            return;
        }
        const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
        const reqHeaders = { Accept: 'application/json', ...headers };
        if (token) reqHeaders.Authorization = `Bearer ${token}`;
        if (payload) {
            reqHeaders['Content-Type'] = 'application/json';
            reqHeaders['Content-Length'] = payload.length;
        }
        const req = clientFor(url).request(
            url,
            { method, headers: reqHeaders, timeout: timeoutMs },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let data = null;
                    if (raw) {
                        try {
                            data = JSON.parse(raw);
                        } catch {
                            data = null;
                        }
                    }
                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve({ status: res.statusCode, data });
                        return;
                    }
                    const err = new Error(
                        (data && data.error && data.error.message) || `Сервер ответил кодом ${res.statusCode}`
                    );
                    err.status = res.statusCode;
                    err.code = data && data.error && data.error.code;
                    err.data = data;
                    reject(err);
                });
            }
        );
        const onAbort = () => {
            req.destroy();
            const err = new Error('Запрос отменён');
            err.code = 'ABORTED';
            reject(err);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        req.on('timeout', () => {
            req.destroy(new Error('Превышено время ожидания ответа сервера'));
        });
        req.on('error', (err) => {
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(err);
        });
        req.on('close', () => {
            if (signal) signal.removeEventListener('abort', onAbort);
        });
        if (payload) req.write(payload);
        req.end();
    });
}

module.exports = { normalizeBaseUrl, buildUrl, jsonRequest };
