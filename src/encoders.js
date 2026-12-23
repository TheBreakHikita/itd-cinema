const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { HttpError } = require('./errors');
const { getSettings, updateSettings } = require('./settings');
const { freeDiskBytes, absFromData } = require('./media');
const { encodingProfileFromConfig } = require('../shared/transcode');

const PAIRING_TTL_MS = 10 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function sha256Hex(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function randomToken(bytes = 32) {
    return crypto.randomBytes(bytes).toString('hex');
}

function normalizePairingCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function makePairingCode() {
    let raw = '';
    for (let i = 0; i < 8; i += 1) {
        raw += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
    return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function parseJson(value, fallback) {
    if (!value) return fallback;
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
        return fallback;
    }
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

function createEncodersService({ db, config, logger = console }) {
    const minReserve = () => config.minFreeDiskMb * 1024 * 1024;

    function externalEnabled() {
        return getSettings(db).externalEncodingEnabled === true;
    }

    function sanitizeEncoderName(name) {
        const cleaned = String(name || '')
            .replace(/[\u0000-\u001f\u007f]/g, '')
            .trim()
            .slice(0, 80);
        return cleaned || 'Компьютер';
    }

    function verifyLease(job, encoderId, leaseToken, now = Date.now()) {
        if (!job || job.state !== 'leased' || job.owner_encoder_id !== Number(encoderId) || !job.lease_token_hash) {
            throw new HttpError(409, 'LEASE_REVOKED', 'Аренда задания отменена');
        }
        if (!leaseToken || sha256Hex(String(leaseToken)) !== job.lease_token_hash) {
            throw new HttpError(403, 'BAD_LEASE_TOKEN', 'Неверный токен аренды');
        }
        if (!job.lease_expires_at || job.lease_expires_at <= now) {
            throw new HttpError(409, 'LEASE_EXPIRED', 'Срок аренды истёк');
        }
        return job;
    }

    function getJobRow(id) {
        return db.prepare('SELECT * FROM encode_jobs WHERE id = ?').get(Number(id)) || null;
    }

    function getJobWithMedia(id) {
        return (
            db
                .prepare(
                    `SELECT j.*, m.title AS media_title, m.duration_sec AS media_duration, m.status AS media_status,
                            m.cancel_requested AS media_cancel_requested
                     FROM encode_jobs j JOIN media m ON m.id = j.media_id
                     WHERE j.id = ?`
                )
                .get(Number(id)) || null
        );
    }

    function createPairingCode(now = Date.now()) {
        const code = makePairingCode();
        db.prepare('DELETE FROM encoder_pairing_codes WHERE expires_at <= ? OR used_at IS NOT NULL').run(now);
        db.prepare(
            'INSERT INTO encoder_pairing_codes (code_hash, expires_at, used_at, created_at) VALUES (?, ?, NULL, ?)'
        ).run(sha256Hex(normalizePairingCode(code)), now + PAIRING_TTL_MS, now);
        return { code, expiresAt: now + PAIRING_TTL_MS };
    }

    function pair({ code, name, version, capabilities }, now = Date.now()) {
        const normalized = normalizePairingCode(code);
        if (normalized.length < 6) throw new HttpError(400, 'BAD_PAIRING_CODE', 'Неверный код подключения');
        const hash = sha256Hex(normalized);
        const row = db
            .prepare('SELECT * FROM encoder_pairing_codes WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?')
            .get(hash, now);
        if (!row) {
            throw new HttpError(400, 'BAD_PAIRING_CODE', 'Код подключения неверный или уже истёк');
        }
        const token = randomToken(32);
        const encoderName = sanitizeEncoderName(name);
        const caps = capabilities && typeof capabilities === 'object' ? capabilities : {};
        const tx = db.transaction(() => {
            const info = db
                .prepare(
                    `INSERT INTO encoders
                        (name, token_hash, enabled, revoked_at, version, capabilities_json, last_seen_at,
                         current_job_id, status, last_error, created_at, updated_at)
                     VALUES (?, ?, 1, NULL, ?, ?, ?, NULL, 'idle', NULL, ?, ?)`
                )
                .run(
                    encoderName,
                    hashToken(token),
                    String(version || '').slice(0, 80) || null,
                    JSON.stringify(caps),
                    now,
                    now,
                    now
                );
            db.prepare('UPDATE encoder_pairing_codes SET used_at = ? WHERE code_hash = ?').run(now, hash);
            return Number(info.lastInsertRowid);
        });
        const id = tx();
        return { token, encoder: getEncoder(id, now) };
    }

    function hashToken(token) {
        return sha256Hex(String(token));
    }

    function getEncoderRow(id) {
        return db.prepare('SELECT * FROM encoders WHERE id = ?').get(Number(id)) || null;
    }

    function authenticateToken(token) {
        if (!token) return null;
        return (
            db
                .prepare('SELECT * FROM encoders WHERE token_hash = ? AND revoked_at IS NULL')
                .get(hashToken(String(token))) || null
        );
    }

    function mapEncoder(row, now, onlineWindowMs) {
        const caps = parseJson(row.capabilities_json, {});
        const online = Boolean(row.last_seen_at && now - row.last_seen_at <= onlineWindowMs);
        let status = row.status || 'idle';
        if (!online) status = 'offline';
        return {
            id: row.id,
            name: row.name,
            enabled: Boolean(row.enabled),
            online,
            status,
            version: row.version || null,
            capabilities: caps,
            lastSeenAt: row.last_seen_at || null,
            currentJobId: row.current_job_id || null,
            currentMediaTitle: row.current_media_title || null,
            currentProgress: row.current_job_progress === null || row.current_job_progress === undefined
                ? null
                : row.current_job_progress,
            lastError: row.last_error || null,
            createdAt: row.created_at
        };
    }

    function getEncoder(id, now = Date.now()) {
        const row = db
            .prepare(
                `SELECT e.*, m.title AS current_media_title, j.progress AS current_job_progress
                 FROM encoders e
                 LEFT JOIN encode_jobs j ON j.id = e.current_job_id
                 LEFT JOIN media m ON m.id = j.media_id
                 WHERE e.id = ?`
            )
            .get(Number(id));
        return row ? mapEncoder(row, now, config.encoderOnlineWindowMs) : null;
    }

    function listEncoders(now = Date.now()) {
        return db
            .prepare(
                `SELECT e.*, m.title AS current_media_title, j.progress AS current_job_progress
                 FROM encoders e
                 LEFT JOIN encode_jobs j ON j.id = e.current_job_id
                 LEFT JOIN media m ON m.id = j.media_id
                 WHERE e.revoked_at IS NULL
                 ORDER BY e.id ASC`
            )
            .all()
            .map((row) => mapEncoder(row, now, config.encoderOnlineWindowMs));
    }

    function revokeLeases({ encoderId = null, now = Date.now() } = {}) {
        const rows = encoderId
            ? db
                  .prepare("SELECT * FROM encode_jobs WHERE state = 'leased' AND owner_encoder_id = ?")
                  .all(Number(encoderId))
            : db.prepare("SELECT * FROM encode_jobs WHERE state = 'leased' AND owner_encoder_id IS NOT NULL").all();
        if (!rows.length) return 0;
        const tx = db.transaction(() => {
            const updateJob = db.prepare(
                `UPDATE encode_jobs
                 SET state = 'ready', owner_encoder_id = NULL, lease_token_hash = NULL, lease_expires_at = NULL,
                     progress = 0, updated_at = ?
                 WHERE id = ? AND state = 'leased'`
            );
            const updateMedia = db.prepare(
                "UPDATE media SET progress = 50, updated_at = ? WHERE id = ? AND status = 'processing'"
            );
            const clearEncoder = db.prepare(
                "UPDATE encoders SET current_job_id = NULL, status = 'idle', updated_at = ? WHERE id = ?"
            );
            for (const job of rows) {
                updateJob.run(now, job.id);
                updateMedia.run(now, job.media_id);
                if (job.owner_encoder_id) clearEncoder.run(now, job.owner_encoder_id);
            }
        });
        tx();
        return rows.length;
    }

    function setExternalEnabled(enabled, now = Date.now()) {
        updateSettings(db, { externalEncodingEnabled: Boolean(enabled) });
        if (!enabled) revokeLeases({ now });
        return getSettings(db);
    }

    function setEncoderEnabled(id, enabled, now = Date.now()) {
        const row = getEncoderRow(id);
        if (!row || row.revoked_at) throw new HttpError(404, 'ENCODER_NOT_FOUND', 'Компьютер-помощник не найден');
        db.prepare('UPDATE encoders SET enabled = ?, updated_at = ? WHERE id = ?').run(enabled ? 1 : 0, now, row.id);
        if (!enabled) revokeLeases({ encoderId: row.id, now });
        return getEncoder(row.id, now);
    }

    function revokeEncoder(id, now = Date.now()) {
        const row = getEncoderRow(id);
        if (!row || row.revoked_at) throw new HttpError(404, 'ENCODER_NOT_FOUND', 'Компьютер-помощник не найден');
        revokeLeases({ encoderId: row.id, now });
        db.prepare(
            `UPDATE encoders
             SET revoked_at = ?, enabled = 0, current_job_id = NULL, status = 'idle', updated_at = ?
             WHERE id = ?`
        ).run(now, now, row.id);
        return true;
    }

    function heartbeat(encoder, payload = {}, now = Date.now()) {
        const row = getEncoderRow(encoder.id);
        if (!row || row.revoked_at) throw new HttpError(401, 'UNAUTHORIZED', 'Помощник отозван');
        const caps = payload.capabilities && typeof payload.capabilities === 'object' ? payload.capabilities : null;
        const status = ['idle', 'encoding', 'paused', 'error'].includes(payload.status) ? payload.status : row.status;
        db.prepare(
            `UPDATE encoders
             SET last_seen_at = ?, version = COALESCE(?, version), capabilities_json = COALESCE(?, capabilities_json),
                 updated_at = ?
             WHERE id = ?`
        ).run(now, payload.version ? String(payload.version).slice(0, 80) : null, caps ? JSON.stringify(caps) : null, now, row.id);

        const allowed = Boolean(row.enabled) && externalEnabled();
        if (!allowed) {
            const cancelled = Boolean(payload.jobId);
            revokeLeases({ encoderId: row.id, now });
            db.prepare("UPDATE encoders SET status = ?, updated_at = ? WHERE id = ?").run(
                status === 'paused' ? 'paused' : 'idle',
                now,
                row.id
            );
            return {
                allowed: false,
                cancel: cancelled,
                encoderEnabled: Boolean(row.enabled),
                externalEncodingEnabled: externalEnabled(),
                leaseExpiresAt: null
            };
        }

        const jobId = Number(payload.jobId) || null;
        if (jobId) {
            const job = getJobRow(jobId);
            if (!job || job.owner_encoder_id !== row.id || job.state !== 'leased') {
                db.prepare('UPDATE encoders SET current_job_id = NULL, status = ?, updated_at = ? WHERE id = ?').run(
                    status,
                    now,
                    row.id
                );
                return {
                    allowed: true,
                    cancel: true,
                    encoderEnabled: true,
                    externalEncodingEnabled: true,
                    leaseExpiresAt: null
                };
            }
            let leaseOk = false;
            try {
                verifyLease(job, row.id, payload.leaseToken, now);
                leaseOk = true;
            } catch {
                leaseOk = false;
            }
            if (!leaseOk) {
                return {
                    allowed: true,
                    cancel: true,
                    encoderEnabled: true,
                    externalEncodingEnabled: true,
                    leaseExpiresAt: job.lease_expires_at
                };
            }
            const expires = now + config.encoderLeaseMs;
            const progress = Number.isFinite(Number(payload.progress))
                ? clamp(Math.round(Number(payload.progress)), 0, 100)
                : Number(job.progress) || 0;
            db.prepare(
                'UPDATE encode_jobs SET lease_expires_at = ?, progress = ?, updated_at = ? WHERE id = ?'
            ).run(expires, progress, now, job.id);
            const mediaProgress = clamp(50 + Math.round(progress * 0.45), 50, 95);
            db.prepare("UPDATE media SET progress = ?, updated_at = ? WHERE id = ? AND status = 'processing'").run(
                mediaProgress,
                now,
                job.media_id
            );
            db.prepare(
                "UPDATE encoders SET current_job_id = ?, status = 'encoding', last_error = NULL, updated_at = ? WHERE id = ?"
            ).run(job.id, now, row.id);
            return {
                allowed: true,
                cancel: false,
                encoderEnabled: true,
                externalEncodingEnabled: true,
                leaseExpiresAt: expires,
                progress
            };
        }

        db.prepare('UPDATE encoders SET current_job_id = NULL, status = ?, updated_at = ? WHERE id = ?').run(
            status === 'paused' ? 'paused' : 'idle',
            now,
            row.id
        );
        return {
            allowed: true,
            cancel: false,
            encoderEnabled: true,
            externalEncodingEnabled: true,
            leaseExpiresAt: null
        };
    }

    function buildJobResult(job, leaseToken) {
        return {
            id: job.id,
            mediaId: job.media_id,
            title: job.media_title,
            durationSec: job.media_duration,
            sourceSize: job.source_size,
            sourceSha256: job.source_sha256,
            leaseToken,
            leaseExpiresAt: job.lease_expires_at,
            profile: encodingProfileFromConfig(config),
            sourceUrl: `/api/encoder/jobs/${job.id}/source`,
            progressUrl: `/api/encoder/jobs/${job.id}/progress`,
            releaseUrl: `/api/encoder/jobs/${job.id}/release`,
            outputInitUrl: `/api/encoder/jobs/${job.id}/output/init`,
            outputChunkUrl: `/api/encoder/jobs/${job.id}/output/chunk`,
            outputCompleteUrl: `/api/encoder/jobs/${job.id}/output/complete`
        };
    }

    function claimRemoteJob(encoder, now = Date.now()) {
        const tx = db.transaction(() => {
            const row = getEncoderRow(encoder.id);
            if (!row || row.revoked_at || !row.enabled) return null;
            if (!externalEnabled()) return null;
            const job = db
                .prepare(
                    `SELECT j.*, m.title AS media_title, m.duration_sec AS media_duration
                     FROM encode_jobs j JOIN media m ON m.id = j.media_id
                     WHERE j.state = 'ready' AND j.remote_blocked = 0
                       AND m.status = 'processing' AND m.cancel_requested = 0
                     ORDER BY j.remote_priority DESC, j.created_at ASC, j.id ASC
                     LIMIT 1`
                )
                .get();
            if (!job) return null;
            const leaseToken = randomToken(24);
            const expires = now + config.encoderLeaseMs;
            const info = db
                .prepare(
                    `UPDATE encode_jobs
                     SET state = 'leased', owner_encoder_id = ?, lease_token_hash = ?, lease_expires_at = ?,
                         progress = 0, error = NULL, updated_at = ?
                     WHERE id = ? AND state = 'ready'`
                )
                .run(row.id, hashToken(leaseToken), expires, now, job.id);
            if (info.changes === 0) return null;
            db.prepare(
                `UPDATE encoders
                 SET current_job_id = ?, status = 'encoding', last_error = NULL, last_seen_at = ?, updated_at = ?
                 WHERE id = ?`
            ).run(job.id, now, now, row.id);
            return buildJobResult(job, leaseToken);
        });
        return tx.immediate();
    }

    function hasOnlineRemote(now = Date.now()) {
        return Boolean(
            db
                .prepare(
                    `SELECT 1 AS x FROM encoders
                     WHERE revoked_at IS NULL AND enabled = 1 AND status != 'paused'
                       AND last_seen_at IS NOT NULL AND last_seen_at >= ?
                     LIMIT 1`
                )
                .get(now - config.encoderOnlineWindowMs)
        );
    }

    function claimLocalJob(now = Date.now()) {
        const tx = db.transaction(() => {
            const remoteOnline = externalEnabled() && hasOnlineRemote(now);
            const waitForRegular = remoteOnline ? now - config.encoderLocalGraceMs : null;
            const waitForPriority = remoteOnline ? now - config.encoderPriorityWaitMs : null;
            const job = db
                .prepare(
                    `SELECT j.*, m.title AS media_title, m.duration_sec AS media_duration
                     FROM encode_jobs j JOIN media m ON m.id = j.media_id
                     WHERE j.state = 'ready'
                       AND m.status = 'processing' AND m.cancel_requested = 0
                       AND (
                           ? = 0
                           OR j.remote_blocked = 1
                           OR (j.remote_priority = 0 AND j.created_at <= ?)
                           OR (j.remote_priority = 1 AND j.created_at <= ?)
                       )
                     ORDER BY j.remote_priority DESC, j.created_at ASC, j.id ASC
                     LIMIT 1`
                )
                .get(remoteOnline ? 1 : 0, waitForRegular, waitForPriority);
            if (!job) return null;
            const info = db
                .prepare(
                    `UPDATE encode_jobs
                     SET state = 'leased', owner_encoder_id = NULL, lease_token_hash = NULL, lease_expires_at = NULL,
                         progress = 0, updated_at = ?
                     WHERE id = ? AND state = 'ready'`
                )
                .run(now, job.id);
            if (info.changes === 0) return null;
            return job;
        });
        return tx.immediate();
    }

    function updateJobProgress(jobId, percent, { encoderId = null, leaseToken = null } = {}, now = Date.now()) {
        const job = getJobRow(jobId);
        if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'Задание не найдено');
        if (encoderId !== null) {
            verifyLease(job, encoderId, leaseToken, now);
        } else if (job.state !== 'leased' || job.owner_encoder_id !== null) {
            throw new HttpError(409, 'JOB_NOT_LEASED', 'Задание не в локальной аренде');
        }
        const progress = clamp(Math.round(Number(percent) || 0), 0, 100);
        db.prepare('UPDATE encode_jobs SET progress = ?, updated_at = ? WHERE id = ?').run(progress, now, job.id);
        const mediaProgress = clamp(50 + Math.round(progress * 0.45), 50, 95);
        db.prepare("UPDATE media SET progress = ?, updated_at = ? WHERE id = ? AND status = 'processing'").run(
            mediaProgress,
            now,
            job.media_id
        );
        return progress;
    }

    function requeueJob(job, { failed = false, error = null, forceLocal = false } = {}, now = Date.now()) {
        const attempts = Number(job.attempts || 0) + (failed ? 1 : 0);
        const remoteBlocked = forceLocal || attempts >= config.encoderMaxAttempts ? 1 : Number(job.remote_blocked || 0);
        db.prepare(
            `UPDATE encode_jobs
             SET state = 'ready', owner_encoder_id = NULL, lease_token_hash = NULL, lease_expires_at = NULL,
                 progress = 0, attempts = ?, remote_blocked = ?, error = ?, updated_at = ?
             WHERE id = ?`
        ).run(attempts, remoteBlocked, error ? String(error).slice(0, 1000) : null, now, job.id);
        db.prepare("UPDATE media SET progress = 50, updated_at = ? WHERE id = ? AND status = 'processing'").run(
            now,
            job.media_id
        );
        if (job.owner_encoder_id) {
            db.prepare(
                'UPDATE encoders SET current_job_id = NULL, status = ?, last_error = ?, updated_at = ? WHERE id = ?'
            ).run(failed ? 'error' : 'idle', error ? String(error).slice(0, 300) : null, now, job.owner_encoder_id);
        }
    }

    function releaseJob(jobId, { encoderId, leaseToken, failed = false, error = null }, now = Date.now()) {
        const job = getJobRow(jobId);
        if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'Задание не найдено');
        if (encoderId !== null && encoderId !== undefined) {
            verifyLease(job, encoderId, leaseToken, now);
        } else if (job.state !== 'leased' || job.owner_encoder_id !== null) {
            throw new HttpError(409, 'JOB_NOT_LEASED', 'Задание не в локальной аренде');
        }
        requeueJob(job, { failed, error, forceLocal: false }, now);
        return { ok: true };
    }

    function failLocalJob(jobId, error, now = Date.now()) {
        const job = getJobRow(jobId);
        if (!job) return;
        requeueJob(job, { failed: true, error, forceLocal: false }, now);
    }

    function expireLeases(now = Date.now()) {
        const rows = db
            .prepare(
                "SELECT * FROM encode_jobs WHERE state = 'leased' AND owner_encoder_id IS NOT NULL AND lease_expires_at <= ?"
            )
            .all(now);
        if (!rows.length) return 0;
        const tx = db.transaction(() => {
            for (const job of rows) {
                requeueJob(job, { failed: true, error: 'Срок аренды истёк' }, now);
            }
        });
        tx();
        return rows.length;
    }

    function createJob({ mediaId, sourcePath, sourceSize, sourceSha256 }, now = Date.now()) {
        const tx = db.transaction(() => {
            db.prepare('DELETE FROM encode_jobs WHERE media_id = ?').run(Number(mediaId));
            const mediaRow = db
                .prepare('SELECT remote_priority FROM media WHERE id = ?')
                .get(Number(mediaId));
            const info = db
                .prepare(
                    `INSERT INTO encode_jobs
                        (media_id, state, progress, attempts, remote_blocked, remote_priority,
                         source_path, source_size, source_sha256, created_at, updated_at)
                     VALUES (?, 'ready', 0, 0, 0, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                    Number(mediaId),
                    mediaRow && mediaRow.remote_priority ? 1 : 0,
                    sourcePath,
                    Number(sourceSize),
                    sourceSha256,
                    now,
                    now
                );
            db.prepare("UPDATE media SET progress = 50, error = NULL, updated_at = ? WHERE id = ? AND status = 'processing'").run(
                now,
                Number(mediaId)
            );
            return Number(info.lastInsertRowid);
        });
        return tx();
    }

    function getLeaseContext(jobId, encoderId, leaseToken, now = Date.now()) {
        const job = getJobWithMedia(jobId);
        if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'Задание не найдено');
        if (job.media_cancel_requested || job.media_status !== 'processing') {
            throw new HttpError(410, 'JOB_CANCELLED', 'Задание отменено');
        }
        verifyLease(job, encoderId, leaseToken, now);
        return job;
    }

    function getSourceForDownload(jobId, encoderId, leaseToken, now = Date.now()) {
        const job = getLeaseContext(jobId, encoderId, leaseToken, now);
        if (!job.source_path) throw new HttpError(409, 'SOURCE_MISSING', 'Исходный файл не найден');
        const abs = absFromData(config, job.source_path);
        if (!fs.existsSync(abs)) throw new HttpError(409, 'SOURCE_MISSING', 'Исходный файл не найден');
        return { filePath: abs, size: fs.statSync(abs).size, sha256: job.source_sha256 };
    }

    function outputDir(job) {
        return path.join(config.workDir, String(job.media_id), 'remote-output');
    }

    function outputMetaPath(job) {
        return path.join(outputDir(job), 'meta.json');
    }

    function outputChunkPath(job, index) {
        return path.join(outputDir(job), `${String(index).padStart(6, '0')}.part`);
    }

    function readOutputMeta(job) {
        try {
            return JSON.parse(fs.readFileSync(outputMetaPath(job), 'utf8'));
        } catch {
            return null;
        }
    }

    function initOutput(jobId, { size, sha256 }, encoderId, leaseToken, now = Date.now()) {
        const job = getLeaseContext(jobId, encoderId, leaseToken, now);
        const bytes = Number(size);
        if (!Number.isFinite(bytes) || bytes <= 0) {
            throw new HttpError(400, 'BAD_OUTPUT_SIZE', 'Некорректный размер результата');
        }
        const hash = String(sha256 || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(hash)) {
            throw new HttpError(400, 'BAD_OUTPUT_HASH', 'Некорректная контрольная сумма результата');
        }
        const available = freeDiskBytes(config.dataDir);
        if (available < minReserve() + bytes) {
            throw new HttpError(507, 'NO_DISK_SPACE', 'Недостаточно свободного места на сервере для результата кодирования');
        }
        const dir = outputDir(job);
        fs.mkdirSync(dir, { recursive: true });
        let meta = readOutputMeta(job);
        if (!meta || meta.size !== bytes || meta.sha256 !== hash) {
            fs.rmSync(dir, { recursive: true, force: true });
            fs.mkdirSync(dir, { recursive: true });
            meta = { size: bytes, sha256: hash, chunkSize: config.encoderChunkBytes };
            fs.writeFileSync(outputMetaPath(job), JSON.stringify(meta));
        }
        const chunks = Math.ceil(bytes / meta.chunkSize);
        const uploaded = [];
        for (let index = 0; index < chunks; index += 1) {
            const expected = Math.min(meta.chunkSize, bytes - index * meta.chunkSize);
            const chunkPath = outputChunkPath(job, index);
            if (fs.existsSync(chunkPath) && fs.statSync(chunkPath).size === expected) uploaded.push(index);
        }
        return { chunkSize: meta.chunkSize, chunks, uploaded };
    }

    async function putOutputChunk(jobId, index, req, encoderId, leaseToken, now = Date.now()) {
        const job = getLeaseContext(jobId, encoderId, leaseToken, now);
        const meta = readOutputMeta(job);
        if (!meta) throw new HttpError(409, 'OUTPUT_NOT_INITIALIZED', 'Загрузка результата не начата');
        const chunkIndex = Number(index);
        const chunks = Math.ceil(meta.size / meta.chunkSize);
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunks) {
            throw new HttpError(400, 'BAD_CHUNK_INDEX', 'Неверный номер части результата');
        }
        const expected = Math.min(meta.chunkSize, meta.size - chunkIndex * meta.chunkSize);
        const target = outputChunkPath(job, chunkIndex);
        const tmp = `${target}.tmp-${crypto.randomUUID()}`;
        await new Promise((resolve, reject) => {
            const out = fs.createWriteStream(tmp);
            let settled = false;
            let received = 0;
            const fail = (err) => {
                if (settled) return;
                settled = true;
                try {
                    out.destroy();
                } catch {
                    // ignore
                }
                try {
                    fs.rmSync(tmp, { force: true });
                } catch {
                    // ignore
                }
                reject(err);
            };
            out.on('error', fail);
            req.on('error', fail);
            req.on('aborted', () => fail(new HttpError(400, 'UPLOAD_ABORTED', 'Загрузка части прервана')));
            req.on('data', (chunk) => {
                if (settled) return;
                received += chunk.length;
                if (received > expected) {
                    req.pause();
                    fail(new HttpError(413, 'CHUNK_TOO_LARGE', 'Часть результата больше ожидаемого размера'));
                    req.resume();
                    return;
                }
                if (!out.write(chunk)) {
                    req.pause();
                    out.once('drain', () => req.resume());
                }
            });
            req.on('end', () => {
                if (settled) return;
                if (received !== expected) {
                    fail(new HttpError(400, 'BAD_CHUNK_SIZE', 'Часть результата имеет неверный размер'));
                    return;
                }
                out.end(() => {
                    if (settled) return;
                    settled = true;
                    try {
                        fs.renameSync(tmp, target);
                        resolve();
                    } catch (err) {
                        try {
                            fs.rmSync(tmp, { force: true });
                        } catch {
                            // ignore
                        }
                        reject(err);
                    }
                });
            });
        });
        return { ok: true, index: chunkIndex, expectedSize: expected };
    }

    function markUploaded(job, { outputSize, outputSha256 }, now = Date.now()) {
        db.prepare(
            `UPDATE encode_jobs
             SET state = 'uploaded', output_size = ?, output_sha256 = ?, lease_token_hash = NULL,
                 lease_expires_at = NULL, progress = 100, error = NULL, updated_at = ?
             WHERE id = ?`
        ).run(Number(outputSize), outputSha256 || null, now, job.id);
        db.prepare("UPDATE media SET progress = 95, updated_at = ? WHERE id = ? AND status = 'processing'").run(
            now,
            job.media_id
        );
        if (job.owner_encoder_id) {
            db.prepare(
                "UPDATE encoders SET current_job_id = NULL, status = 'idle', last_error = NULL, updated_at = ? WHERE id = ?"
            ).run(now, job.owner_encoder_id);
        }
    }

    async function completeOutput(jobId, encoderId, leaseToken, now = Date.now()) {
        const job = getLeaseContext(jobId, encoderId, leaseToken, now);
        const meta = readOutputMeta(job);
        if (!meta) throw new HttpError(409, 'OUTPUT_NOT_INITIALIZED', 'Загрузка результата не начата');
        const chunks = Math.ceil(meta.size / meta.chunkSize);
        for (let index = 0; index < chunks; index += 1) {
            const expected = Math.min(meta.chunkSize, meta.size - index * meta.chunkSize);
            const chunkPath = outputChunkPath(job, index);
            if (!fs.existsSync(chunkPath) || fs.statSync(chunkPath).size !== expected) {
                throw new HttpError(409, 'OUTPUT_INCOMPLETE', `Не загружена часть результата ${index + 1} из ${chunks}`);
            }
        }
        const dir = outputDir(job);
        const finalPath = path.join(config.workDir, String(job.media_id), 'playback.mp4');
        for (let index = 0; index < chunks; index += 1) {
            const chunkPath = outputChunkPath(job, index);
            await new Promise((resolve, reject) => {
                const rs = fs.createReadStream(chunkPath);
                const out = fs.createWriteStream(finalPath, { flags: index === 0 ? 'w' : 'a' });
                let settled = false;
                const fail = (err) => {
                    if (settled) return;
                    settled = true;
                    rs.destroy();
                    out.destroy();
                    reject(err);
                };
                rs.on('error', fail);
                out.on('error', fail);
                out.on('finish', () => {
                    if (settled) return;
                    settled = true;
                    resolve();
                });
                rs.pipe(out);
            });
        }
        const size = fs.statSync(finalPath).size;
        if (size !== meta.size) {
            fs.rmSync(finalPath, { force: true });
            throw new HttpError(400, 'BAD_OUTPUT_SIZE', 'Собранный результат имеет неверный размер');
        }
        const hash = await sha256File(finalPath);
        if (hash !== meta.sha256) {
            fs.rmSync(finalPath, { force: true });
            fs.rmSync(dir, { recursive: true, force: true });
            throw new HttpError(400, 'BAD_OUTPUT_HASH', 'Контрольная сумма результата не совпала');
        }
        fs.rmSync(dir, { recursive: true, force: true });
        markUploaded(job, { outputSize: size, outputSha256: hash }, now);
        return getJobRow(job.id);
    }

    function markLocalUploaded(jobId, { outputSize, outputSha256 }, now = Date.now()) {
        const job = getJobRow(jobId);
        if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'Задание не найдено');
        markUploaded(job, { outputSize, outputSha256 }, now);
        return getJobRow(jobId);
    }

    function nextUploadedJob(now = Date.now()) {
        return (
            db
                .prepare(
                    `SELECT j.*, m.title AS media_title, m.duration_sec AS media_duration, m.status AS media_status,
                            m.cancel_requested AS media_cancel_requested
                     FROM encode_jobs j JOIN media m ON m.id = j.media_id
                     WHERE j.state = 'uploaded' AND m.status = 'processing' AND m.cancel_requested = 0
                     ORDER BY j.updated_at ASC, j.id ASC
                     LIMIT 1`
                )
                .get() || null
        );
    }

    function deleteJob(jobId) {
        db.prepare('DELETE FROM encode_jobs WHERE id = ?').run(Number(jobId));
    }

    function cleanupRemoteOutput(mediaId) {
        try {
            fs.rmSync(path.join(config.workDir, String(mediaId), 'remote-output'), { recursive: true, force: true });
        } catch {
            // ignore
        }
    }

    return {
        externalEnabled,
        createPairingCode,
        pair,
        authenticateToken,
        getEncoder,
        listEncoders,
        heartbeat,
        setExternalEnabled,
        setEncoderEnabled,
        revokeEncoder,
        revokeLeases,
        expireLeases,
        claimRemoteJob,
        claimLocalJob,
        updateJobProgress,
        releaseJob,
        failLocalJob,
        requeueJob,
        createJob,
        getJobRow,
        getJobWithMedia,
        getSourceForDownload,
        initOutput,
        putOutputChunk,
        completeOutput,
        markLocalUploaded,
        nextUploadedJob,
        deleteJob,
        cleanupRemoteOutput,
        sha256File,
        hashToken,
        randomToken,
        verifyLease
    };
}

module.exports = { createEncodersService, sha256Hex, sha256File, randomToken, normalizePairingCode };
