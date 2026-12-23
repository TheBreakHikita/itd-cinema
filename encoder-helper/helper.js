#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig, saveConfig, CONFIG_PATH } = require('./config');
const { normalizeBaseUrl, jsonRequest } = require('./api');
const { checkTools, testEncoders, transcodeLocal } = require('./ffmpeg');
const { downloadFile, uploadOutput, sha256File } = require('./transfer');
const { parseFfmpegProgressLine } = require('../shared/transcode');
const { startPanel } = require('./panel');

const VERSION = '1.0.0';

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function freeDiskBytes(dir) {
    try {
        const stat = fs.statfsSync(dir);
        return Number(stat.bavail) * Number(stat.bsize);
    } catch {
        return Infinity;
    }
}

function errorText(err) {
    return String((err && err.message) || err || 'Неизвестная ошибка');
}

function isAuthError(err) {
    return Boolean(err && (err.status === 401 || err.code === 'UNAUTHORIZED'));
}

class HelperController {
    constructor() {
        this.config = loadConfig();
        this.stopping = false;
        this.runtimeRunning = false;
        this.runtimeStop = false;
        this.active = null;
        this.lastNetworkLogAt = 0;
        this.lastHeartbeatOkAt = Date.now();
        this.state = {
            version: VERSION,
            paired: Boolean(this.config.token && this.config.serverUrl),
            connected: false,
            serverUrl: this.config.serverUrl,
            name: this.config.name,
            paused: Boolean(this.config.paused),
            status: 'idle',
            job: null,
            lastError: null,
            logs: [],
            server: {
                allowed: false,
                externalEncodingEnabled: false,
                encoderEnabled: false
            },
            diagnostics: {
                tools: null,
                encoders: null,
                serverOk: false,
                serverTime: null
            }
        };
        this.capabilities = {
            platform: process.platform,
            arch: process.arch,
            node: process.version
        };
    }

    log(message, level = 'info') {
        const entry = { time: Date.now(), level, message: String(message) };
        this.state.logs.unshift(entry);
        if (this.state.logs.length > 120) this.state.logs.length = 120;
        const line = `[helper] ${entry.message}`;
        if (level === 'error') console.error(line);
        else if (level === 'warn') console.warn(line);
        else console.log(line);
    }

    getPublicState() {
        return {
            version: this.state.version,
            paired: this.state.paired,
            connected: this.state.connected,
            serverUrl: this.state.serverUrl,
            name: this.state.name,
            paused: this.state.paused,
            status: this.state.status,
            job: this.state.job,
            lastError: this.state.lastError,
            logs: this.state.logs.slice(0, 40),
            server: this.state.server,
            diagnostics: this.state.diagnostics,
            configPath: CONFIG_PATH,
            workDir: this.config.workDir
        };
    }

    async refreshDiagnostics() {
        try {
            const result = await checkTools({
                ffmpegBin: this.config.ffmpegBin,
                ffprobeBin: this.config.ffprobeBin
            });
            const encoders = await testEncoders({ ffmpegBin: this.config.ffmpegBin });
            this.state.diagnostics.tools = result;
            this.state.diagnostics.encoders = encoders;
            if (!encoders.ok) {
                this.state.lastError = 'ffmpeg не поддерживает libx264 или AAC';
            }
        } catch (err) {
            this.state.diagnostics.tools = { ok: false, error: errorText(err) };
            this.state.diagnostics.encoders = { ok: false, libx264: false, aac: false };
        }
        if (this.config.serverUrl) {
            try {
                const res = await jsonRequest(this.config.serverUrl, 'GET', '/healthz', { timeoutMs: 8000 });
                this.state.diagnostics.serverOk = Boolean(res.data && res.data.ok);
                this.state.diagnostics.serverTime = res.data ? res.data.time : null;
            } catch {
                this.state.diagnostics.serverOk = false;
            }
        }
    }

    async pair({ serverUrl, code, name }) {
        const base = normalizeBaseUrl(serverUrl);
        const encoderName = String(name || this.config.name || 'Компьютер').trim().slice(0, 80) || 'Компьютер';
        if (!String(code || '').trim()) throw new Error('Введите код подключения из админки');
        const tools = this.state.diagnostics.tools;
        const encoders = this.state.diagnostics.encoders;
        const res = await jsonRequest(base, 'POST', '/api/encoder/pair', {
            body: {
                code: String(code).trim(),
                name: encoderName,
                version: VERSION,
                capabilities: {
                    ...this.capabilities,
                    ffmpeg: tools && tools.ffmpeg ? tools.ffmpeg : null,
                    encoders: encoders || null
                }
            },
            timeoutMs: 20000
        });
        const token = res.data && res.data.token;
        if (!token) throw new Error('Сервер не выдал токен помощника');
        this.config.serverUrl = base;
        this.config.name = encoderName;
        this.config.token = token;
        this.config.paused = false;
        saveConfig(this.config);
        this.state.paired = true;
        this.state.serverUrl = base;
        this.state.name = encoderName;
        this.state.paused = false;
        this.state.lastError = null;
        this.log(`Компьютер «${encoderName}» подключён к ${base}`);
        this.startRuntime();
        return res.data.encoder || null;
    }

    unpair() {
        this.stopRuntime();
        this.config.token = '';
        this.config.paused = false;
        saveConfig(this.config);
        this.state.paired = false;
        this.state.connected = false;
        this.state.paused = false;
        this.state.status = 'idle';
        this.state.server.allowed = false;
        this.log('Компьютер отвязан от сервера', 'warn');
    }

    setPaused(paused) {
        const next = Boolean(paused);
        this.config.paused = next;
        saveConfig(this.config);
        this.state.paused = next;
        this.state.status = next ? 'paused' : this.active ? 'encoding' : 'idle';
        if (next) {
            this.log('Пауза: новые задания не берутся', 'warn');
            if (this.active) {
                this.active.cancelReason = 'paused';
                this.active.controller.abort();
            }
        } else {
            this.log('Помощник включён');
            if (this.state.paired) this.startRuntime();
        }
        return this.state.paused;
    }

    startRuntime() {
        if (this.runtimeRunning) return;
        if (!this.config.token || !this.config.serverUrl) return;
        this.runtimeStop = false;
        this.runtimeRunning = true;
        Promise.all([this.heartbeatLoop(), this.claimLoop()]).finally(() => {
            this.runtimeRunning = false;
            if (!this.runtimeStop && !this.stopping && this.config.token) {
                setTimeout(() => this.startRuntime(), 2000);
            }
        });
    }

    stopRuntime() {
        this.runtimeStop = true;
        if (this.active) {
            this.active.cancelReason = 'stop';
            this.active.controller.abort();
        }
    }

    authFailed(err) {
        this.log(`Токен помощника отклонён: ${errorText(err)}. Подключите компьютер заново.`, 'error');
        this.config.token = '';
        saveConfig(this.config);
        this.state.paired = false;
        this.state.connected = false;
        this.state.lastError = 'Токен отклонён — подключите компьютер заново';
        this.stopRuntime();
    }

    async heartbeatLoop() {
        while (!this.runtimeStop && !this.stopping) {
            const started = Date.now();
            try {
                if (!this.config.token || !this.config.serverUrl) break;
                const job = this.active ? this.active.job : null;
                let jobProgress = 0;
                if (this.state.job) {
                    if (this.state.job.phase === 'encode') jobProgress = this.state.job.progress;
                    else if (this.state.job.phase === 'upload') jobProgress = 100;
                }
                const payload = {
                    version: VERSION,
                    status: this.config.paused ? 'paused' : this.active ? 'encoding' : 'idle',
                    capabilities: {
                        ...this.capabilities,
                        ffmpeg: this.state.diagnostics.tools && this.state.diagnostics.tools.ffmpeg
                    },
                    jobId: job ? job.id : null,
                    leaseToken: job ? job.leaseToken : null,
                    progress: jobProgress
                };
                const res = await jsonRequest(this.config.serverUrl, 'POST', '/api/encoder/heartbeat', {
                    token: this.config.token,
                    body: payload,
                    timeoutMs: 15000
                });
                this.state.connected = true;
                this.lastHeartbeatOkAt = Date.now();
                this.state.server = {
                    allowed: Boolean(res.data && res.data.allowed),
                    externalEncodingEnabled: Boolean(res.data && res.data.externalEncodingEnabled),
                    encoderEnabled: Boolean(res.data && res.data.encoderEnabled)
                };
                if (res.data && res.data.cancel && this.active && !this.active.cancelReason) {
                    this.active.cancelReason = 'server';
                    this.active.controller.abort();
                }
            } catch (err) {
                if (isAuthError(err)) {
                    this.authFailed(err);
                    break;
                }
                this.state.connected = false;
                this.state.server.allowed = false;
                const now = Date.now();
                if (now - this.lastNetworkLogAt > 60000) {
                    this.lastNetworkLogAt = now;
                    this.log(`Нет связи с сервером: ${errorText(err)}`, 'warn');
                }
                if (this.active && !this.active.cancelReason && now - this.lastHeartbeatOkAt > 30000) {
                    this.active.cancelReason = 'connection';
                    this.active.controller.abort();
                }
            }
            const wait = Math.max(1000, this.config.heartbeatMs - (Date.now() - started));
            await this.sleepInterruptible(wait);
        }
    }

    async claimLoop() {
        while (!this.runtimeStop && !this.stopping) {
            if (!this.config.token || !this.config.serverUrl) break;
            if (this.config.paused || this.active) {
                await this.sleepInterruptible(500);
                continue;
            }
            if (this.state.connected && this.state.server.allowed === false) {
                await this.sleepInterruptible(1000);
                continue;
            }
            if (this.state.diagnostics.encoders && this.state.diagnostics.encoders.ok === false) {
                await this.sleepInterruptible(3000);
                continue;
            }
            try {
                const res = await jsonRequest(this.config.serverUrl, 'POST', '/api/encoder/jobs/claim', {
                    token: this.config.token,
                    timeoutMs: 20000
                });
                this.state.connected = true;
                const job = res.data && res.data.job;
                if (job) {
                    await this.runJob(job);
                    continue;
                }
            } catch (err) {
                if (isAuthError(err)) {
                    this.authFailed(err);
                    break;
                }
                this.state.connected = false;
                const now = Date.now();
                if (now - this.lastNetworkLogAt > 60000) {
                    this.lastNetworkLogAt = now;
                    this.log(`Ошибка получения задания: ${errorText(err)}`, 'warn');
                }
                await this.sleepInterruptible(3000);
                continue;
            }
            await this.sleepInterruptible(this.config.pollMs);
        }
    }

    sleepInterruptible(ms) {
        const until = Date.now() + ms;
        while (!this.runtimeStop && !this.stopping && Date.now() < until) {
            const left = until - Date.now();
            const chunk = Math.min(left, 250);
            return new Promise((resolve) => setTimeout(resolve, chunk)).then(() => this.sleepInterruptible(left - chunk));
        }
        return Promise.resolve();
    }

    async releaseBestEffort(job, failed, error) {
        if (!this.config.token || !this.config.serverUrl) return;
        try {
            await jsonRequest(this.config.serverUrl, 'POST', job.releaseUrl, {
                token: this.config.token,
                body: {
                    leaseToken: job.leaseToken,
                    failed: Boolean(failed),
                    error: error ? String(error).slice(0, 1000) : undefined
                },
                timeoutMs: 12000
            });
        } catch (err) {
            if (isAuthError(err)) {
                this.authFailed(err);
            }
        }
    }

    async runJob(job) {
        const controller = new AbortController();
        const active = { job, controller, cancelReason: null };
        this.active = active;
        this.state.status = 'encoding';
        this.state.lastError = null;
        this.state.job = {
            id: job.id,
            title: job.title || `Фильм #${job.mediaId}`,
            phase: 'download',
            progress: 0,
            speed: null,
            etaSec: null,
            sizeBytes: job.sourceSize || null
        };
        const jobDir = path.join(this.config.workDir, `job-${job.id}`);
        try {
            fs.rmSync(jobDir, { recursive: true, force: true });
            fs.mkdirSync(jobDir, { recursive: true });
            const free = freeDiskBytes(jobDir);
            const needed = (Number(job.sourceSize) || 0) * 2 + 2 * 1024 * 1024 * 1024;
            if (Number.isFinite(free) && free < needed) {
                throw new Error('Недостаточно свободного места на диске компьютера для кодирования');
            }
            this.log(`Взято задание #${job.id}: «${this.state.job.title}»`);
            const sourcePath = path.join(jobDir, 'source.bin');
            await downloadFile({
                baseUrl: this.config.serverUrl,
                token: this.config.token,
                job,
                destPath: sourcePath,
                signal: controller.signal,
                onProgress: (percent) => {
                    if (this.state.job) {
                        this.state.job.progress = percent;
                        this.state.job.phase = 'download';
                    }
                }
            });
            if (this.state.job) {
                this.state.job.phase = 'encode';
                this.state.job.progress = 0;
                this.state.job.speed = null;
                this.state.job.etaSec = null;
            }
            const outputPath = path.join(jobDir, 'playback.mp4');
            this.log(`Кодирование #${job.id}`);
            let lastProgressUpdate = 0;
            await transcodeLocal({
                ffmpegBin: this.config.ffmpegBin,
                ffprobeBin: this.config.ffprobeBin,
                source: sourcePath,
                output: outputPath,
                durationSec: Number(job.durationSec) || 0,
                profile: job.profile || {},
                signal: controller.signal,
                onProgress: (percent) => {
                    if (!this.state.job) return;
                    this.state.job.progress = percent;
                    const duration = Number(job.durationSec) || 0;
                    const speed = this.state.job.speed;
                    if (duration > 0 && speed > 0) {
                        this.state.job.etaSec = Math.max(0, (duration * (1 - percent / 100)) / speed);
                    }
                    lastProgressUpdate = Date.now();
                },
                onLine: (line) => {
                    const parsed = parseFfmpegProgressLine(line);
                    if (parsed && parsed.speed !== undefined && parsed.speed !== null && this.state.job) {
                        this.state.job.speed = parsed.speed;
                    }
                }
            });
            if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
                throw new Error('ffmpeg не создал итоговый файл');
            }
            const size = fs.statSync(outputPath).size;
            const maxSize = 2 * 1024 * 1024 * 1024;
            if (size > maxSize) throw new Error('Результат кодирования слишком большой');
            if (this.state.job) {
                this.state.job.phase = 'upload';
                this.state.job.progress = 0;
                this.state.job.speed = null;
                this.state.job.etaSec = null;
            }
            this.log(`Загрузка результата #${job.id} (${(size / 1024 / 1024).toFixed(1)} МБ)`);
            const hash = await sha256File(outputPath);
            await uploadOutput({
                baseUrl: this.config.serverUrl,
                token: this.config.token,
                job,
                filePath: outputPath,
                size,
                sha256: hash,
                chunkBytes: this.config.chunkBytes,
                signal: controller.signal,
                onProgress: (bytes, total) => {
                    if (this.state.job && total > 0) this.state.job.progress = (bytes / total) * 100;
                }
            });
            this.log(`Задание #${job.id} выполнено`);
            void lastProgressUpdate;
        } catch (err) {
            if (controller.signal.aborted || (err && err.isAborted)) {
                const reason = active.cancelReason || 'pause';
                if (reason === 'server') {
                    this.log(`Задание #${job.id} отменено сервером`, 'warn');
                } else if (reason === 'connection') {
                    this.log(`Задание #${job.id} остановлено: потеряна связь с сервером`, 'error');
                } else if (reason === 'paused') {
                    this.log(`Задание #${job.id} остановлено: пауза`, 'warn');
                    await this.releaseBestEffort(job, false, 'Пауза на компьютере-помощнике');
                } else {
                    this.log(`Задание #${job.id} остановлено`, 'warn');
                    await this.releaseBestEffort(job, false, 'Помощник остановлен');
                }
                this.state.lastError = null;
            } else {
                const message = errorText(err);
                this.state.lastError = `Ошибка задания #${job.id}: ${message}`;
                this.log(this.state.lastError, 'error');
                await this.releaseBestEffort(job, true, message);
            }
        } finally {
            try {
                fs.rmSync(jobDir, { recursive: true, force: true });
            } catch {
                // ignore
            }
            this.active = null;
            this.state.job = null;
            this.state.status = this.config.paused ? 'paused' : 'idle';
            if (!this.runtimeStop && !this.stopping && this.state.paired) {
                // claim loop will continue
            }
        }
    }

    async start() {
        this.log(`ИТД Encoder Helper ${VERSION}, ПК: ${this.config.name}`);
        await this.refreshDiagnostics();
        if (this.state.diagnostics.tools && this.state.diagnostics.tools.ok) {
            this.log(`ffmpeg: ${this.state.diagnostics.tools.ffmpeg}`);
        } else {
            this.log('ffmpeg/ffprobe не найдены. Установите ffmpeg и добавьте его в PATH.', 'error');
        }
        if (this.state.paired) {
            this.log(`Подключение к ${this.config.serverUrl}`);
            this.startRuntime();
        } else {
            this.log('Компьютер ещё не подключён. Откройте локальную панель и введите код из админки.');
        }
        startPanel({ controller: this });
    }

    async shutdown() {
        this.stopping = true;
        this.stopRuntime();
        await this.sleepInterruptible(300);
    }
}

if (require.main === module) {
    const controller = new HelperController();
    controller.start().catch((err) => {
        console.error('[helper] Фатальная ошибка:', err);
        process.exitCode = 1;
    });
    const shutdown = async () => {
        await controller.shutdown();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

module.exports = { HelperController };
