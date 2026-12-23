'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { buildUrl, jsonRequest } = require('./api');

function clientFor(url) {
    return url.protocol === 'https:' ? https : http;
}

function sha256File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('error', reject);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbort(err) {
    return Boolean(err && (err.code === 'ABORTED' || err.name === 'AbortError' || err.isAborted));
}

function abortError() {
    const err = new Error('Операция отменена');
    err.code = 'ABORTED';
    err.isAborted = true;
    return err;
}

function downloadSlice({ url, token, leaseToken, offset, partPath, total, onProgress, signal }) {
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            reject(abortError());
            return;
        }
        const headers = {
            Authorization: `Bearer ${token}`,
            'X-Lease-Token': leaseToken,
            Accept: 'application/octet-stream'
        };
        if (offset > 0) headers.Range = `bytes=${offset}-`;
        const req = clientFor(url).request(url, { method: 'GET', headers }, (res) => {
            if (signal && signal.aborted) {
                res.destroy();
                reject(abortError());
                return;
            }
            const status = res.statusCode;
            if (status === 200 && offset > 0) {
                offset = 0;
            } else if (status !== 200 && status !== 206) {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    let message = `Сервер ответил кодом ${status}`;
                    try {
                        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                        if (data && data.error && data.error.message) message = data.error.message;
                    } catch {
                        // ignore
                    }
                    const err = new Error(message);
                    err.status = status;
                    reject(err);
                });
                return;
            }
            const out = fs.createWriteStream(partPath, { flags: offset > 0 ? 'a' : 'w' });
            let received = offset;
            let settled = false;
            const fail = (err) => {
                if (settled) return;
                settled = true;
                try {
                    out.destroy();
                } catch {
                    // ignore
                }
                try {
                    res.destroy();
                } catch {
                    // ignore
                }
                reject(err);
            };
            const onAbort = () => {
                fail(abortError());
            };
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
            res.on('data', (chunk) => {
                received += chunk.length;
                if (total > 0 && onProgress) {
                    try {
                        onProgress(Math.min(100, (received / total) * 100), received, total);
                    } catch {
                        // ignore
                    }
                }
            });
            res.on('aborted', () => fail(new Error('Соединение прервано при скачивании исходника')));
            res.on('error', fail);
            out.on('error', fail);
            out.on('finish', () => {
                if (settled) return;
                settled = true;
                if (signal) signal.removeEventListener('abort', onAbort);
                resolve({ received, status });
            });
            res.pipe(out);
        });
        req.setTimeout(120000, () => req.destroy(new Error('Сервер не отвечает при скачивании исходника')));
        req.on('error', (err) => {
            if (signal && signal.aborted) reject(abortError());
            else reject(err);
        });
        if (signal) {
            signal.addEventListener('abort', () => req.destroy(abortError()), { once: true });
        }
        req.end();
    });
}

async function downloadFile({
    baseUrl,
    token,
    job,
    destPath,
    onProgress,
    signal,
    retries = 3
}) {
    const partPath = `${destPath}.part`;
    const url = buildUrl(baseUrl, job.sourceUrl);
    const total = Number(job.sourceSize) || 0;
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    let lastError = null;
    for (let attempt = 1; attempt <= retries; attempt += 1) {
        if (signal && signal.aborted) throw abortError();
        try {
            let offset = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
            if (total > 0 && offset > total) {
                fs.rmSync(partPath, { force: true });
                offset = 0;
            }
            if (total > 0 && offset === total) {
                // already fully downloaded
            } else {
                const result = await downloadSlice({
                    url,
                    token,
                    leaseToken: job.leaseToken,
                    offset,
                    partPath,
                    total,
                    onProgress,
                    signal
                });
                if (total > 0 && result.received !== total) {
                    throw new Error(`Скачан неполный исходник: ${result.received} из ${total} байт`);
                }
            }
            const hash = await sha256File(partPath);
            if (job.sourceSha256 && hash !== job.sourceSha256) {
                throw new Error('Контрольная сумма исходника не совпала');
            }
            fs.renameSync(partPath, destPath);
            return { size: fs.statSync(destPath).size, sha256: hash };
        } catch (err) {
            lastError = err;
            if (signal && signal.aborted) throw abortError();
            if ([401, 403, 404, 409, 410].includes(err.status)) throw err;
            if (attempt < retries) await sleep(1000 * attempt);
        }
    }
    throw lastError || new Error('Не удалось скачать исходник');
}

function putChunk({ url, token, leaseToken, filePath, start, end, total, onProgress, signal }) {
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
            reject(abortError());
            return;
        }
        const length = end - start + 1;
        const req = clientFor(url).request(
            url,
            {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'X-Lease-Token': leaseToken,
                    'Content-Type': 'application/octet-stream',
                    'Content-Length': length
                }
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve({ status: res.statusCode });
                        return;
                    }
                    let message = `Сервер ответил кодом ${res.statusCode}`;
                    try {
                        const data = JSON.parse(raw);
                        if (data && data.error && data.error.message) message = data.error.message;
                    } catch {
                        // ignore
                    }
                    const err = new Error(message);
                    err.status = res.statusCode;
                    reject(err);
                });
            }
        );
        const rs = fs.createReadStream(filePath, { start, end });
        let settled = false;
        const fail = (err) => {
            if (settled) return;
            settled = true;
            try {
                rs.destroy();
            } catch {
                // ignore
            }
            try {
                req.destroy();
            } catch {
                // ignore
            }
            reject(err);
        };
        if (signal) {
            signal.addEventListener(
                'abort',
                () => {
                    fail(abortError());
                },
                { once: true }
            );
        }
        let sent = 0;
        rs.on('data', (chunk) => {
            sent += chunk.length;
            if (total > 0 && onProgress) {
                try {
                    onProgress(Math.min(100, (sent / total) * 100), sent, total);
                } catch {
                    // ignore
                }
            }
        });
        rs.on('error', fail);
        req.on('error', (err) => {
            if (signal && signal.aborted) fail(abortError());
            else fail(err);
        });
        req.setTimeout(120000, () => fail(new Error('Сервер не отвечает при загрузке результата')));
        rs.pipe(req);
    });
}

async function uploadOutput({
    baseUrl,
    token,
    job,
    filePath,
    size,
    sha256,
    chunkBytes,
    onProgress,
    signal,
    retries = 3
}) {
    const init = await jsonRequest(baseUrl, 'POST', job.outputInitUrl, {
        token,
        body: { size, sha256, leaseToken: job.leaseToken },
        signal
    });
    const serverChunk = Number(init.data.chunkSize) || chunkBytes;
    const chunks = Number(init.data.chunks);
    const uploaded = new Set(Array.isArray(init.data.uploaded) ? init.data.uploaded.map(Number) : []);
    const urlBase = buildUrl(baseUrl, job.outputChunkUrl);
    let uploadedBytes = 0;
    for (let index = 0; index < chunks; index += 1) {
        const start = index * serverChunk;
        const end = Math.min(size - 1, start + serverChunk - 1);
        if (uploaded.has(index)) {
            uploadedBytes += end - start + 1;
            continue;
        }
        if (signal && signal.aborted) throw abortError();
        const chunkUrl = new URL(`${urlBase.toString().replace(/\/+$/, '')}/${index}`);
        let lastError = null;
        for (let attempt = 1; attempt <= retries; attempt += 1) {
            try {
                await putChunk({
                    url: chunkUrl,
                    token,
                    leaseToken: job.leaseToken,
                    filePath,
                    start,
                    end,
                    total: size,
                    onProgress: (p, bytes) => {
                        if (onProgress) onProgress(uploadedBytes + bytes, size);
                    },
                    signal
                });
                lastError = null;
                break;
            } catch (err) {
                lastError = err;
                if (signal && signal.aborted) throw abortError();
                if ([401, 403, 404, 409, 410, 413].includes(err.status)) throw err;
                if (attempt < retries) await sleep(700 * attempt);
            }
        }
        if (lastError) throw lastError;
        uploadedBytes += end - start + 1;
        if (onProgress) onProgress(uploadedBytes, size);
    }
    await jsonRequest(baseUrl, 'POST', job.outputCompleteUrl, {
        token,
        body: { leaseToken: job.leaseToken },
        timeoutMs: 120000,
        signal
    });
    return { uploadedBytes };
}

module.exports = { downloadFile, uploadOutput, sha256File };
