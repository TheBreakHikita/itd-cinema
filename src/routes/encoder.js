const fs = require('fs');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { HttpError, asyncHandler } = require('../errors');
const { formatZodError } = require('../util/validation');

const pairSchema = z.object({
    code: z.string().trim().min(4).max(64),
    name: z.string().trim().max(80).optional(),
    version: z.string().trim().max(80).optional(),
    capabilities: z.record(z.any()).optional()
});

const heartbeatSchema = z.object({
    version: z.string().trim().max(80).optional(),
    status: z.enum(['idle', 'encoding', 'paused', 'error']).optional(),
    capabilities: z.record(z.any()).optional(),
    jobId: z.coerce.number().int().positive().nullable().optional(),
    leaseToken: z.string().max(200).nullable().optional(),
    progress: z.coerce.number().finite().min(0).max(100).optional()
});

const progressSchema = z.object({
    progress: z.coerce.number().finite().min(0).max(100),
    leaseToken: z.string().min(1).max(200)
});

const releaseSchema = z.object({
    leaseToken: z.string().min(1).max(200),
    failed: z.boolean().optional(),
    error: z.string().max(1000).optional()
});

const initOutputSchema = z.object({
    size: z.coerce.number().int().positive(),
    sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
    leaseToken: z.string().min(1).max(200)
});

function parseBody(schema, body) {
    const parsed = schema.safeParse(body || {});
    if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
    return parsed.data;
}

function createEncoderRouter({ config, encoders }) {
    const router = express.Router();

    const pairLimiter = rateLimit({
        windowMs: 10 * 60 * 1000,
        limit: 20,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (req, res) => {
            res.status(429).json({
                error: { code: 'RATE_LIMITED', message: 'Слишком много попыток подключения. Попробуйте позже.' }
            });
        }
    });

    router.post(
        '/pair',
        pairLimiter,
        asyncHandler(async (req, res) => {
            const data = parseBody(pairSchema, req.body);
            const result = encoders.pair(data);
            res.status(201).json(result);
        })
    );

    router.use((req, res, next) => {
        const header = String(req.get('authorization') || '');
        const match = /^Bearer\s+(.+)$/i.exec(header);
        if (!match) {
            next(new HttpError(401, 'UNAUTHORIZED', 'Нужен токен помощника'));
            return;
        }
        const encoder = encoders.authenticateToken(match[1].trim());
        if (!encoder) {
            next(new HttpError(401, 'UNAUTHORIZED', 'Неверный или отозванный токен помощника'));
            return;
        }
        req.encoder = encoder;
        next();
    });

    router.post('/heartbeat', (req, res, next) => {
        try {
            const data = parseBody(heartbeatSchema, req.body);
            res.json(encoders.heartbeat(req.encoder, data));
        } catch (err) {
            next(err);
        }
    });

    router.post('/jobs/claim', (req, res, next) => {
        try {
            const job = encoders.claimRemoteJob(req.encoder);
            if (!job) {
                res.status(204).end();
                return;
            }
            res.json({ job });
        } catch (err) {
            next(err);
        }
    });

    router.post(
        '/jobs/:id/progress',
        asyncHandler(async (req, res) => {
            const data = parseBody(progressSchema, req.body);
            const progress = encoders.updateJobProgress(
                req.params.id,
                data.progress,
                { encoderId: req.encoder.id, leaseToken: data.leaseToken }
            );
            res.json({ ok: true, progress });
        })
    );

    router.post(
        '/jobs/:id/release',
        asyncHandler(async (req, res) => {
            const data = parseBody(releaseSchema, req.body);
            res.json(
                encoders.releaseJob(req.params.id, {
                    encoderId: req.encoder.id,
                    leaseToken: data.leaseToken,
                    failed: Boolean(data.failed),
                    error: data.error || null
                })
            );
        })
    );

    router.get(
        '/jobs/:id/source',
        asyncHandler(async (req, res) => {
            const leaseToken = req.get('x-lease-token') || String(req.query.lease || '');
            const source = encoders.getSourceForDownload(req.params.id, req.encoder.id, leaseToken);
            const total = source.size;
            const rangeHeader = req.get('range');
            const headers = {
                'Content-Type': 'application/octet-stream',
                'Accept-Ranges': 'bytes',
                'Cache-Control': 'no-store',
                'Content-Disposition': 'attachment; filename="source.bin"'
            };
            if (rangeHeader) {
                const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
                if (!match) {
                    res.status(416).set('Content-Range', `bytes */${total}`).end();
                    return;
                }
                let start;
                let end;
                if (match[1] === '' && match[2] !== '') {
                    const suffix = Number(match[2]);
                    start = Math.max(0, total - suffix);
                    end = total - 1;
                } else {
                    start = Number(match[1]);
                    end = match[2] === '' ? total - 1 : Math.min(total - 1, Number(match[2]));
                }
                if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
                    res.status(416).set('Content-Range', `bytes */${total}`).end();
                    return;
                }
                res.status(206);
                res.set({
                    ...headers,
                    'Content-Range': `bytes ${start}-${end}/${total}`,
                    'Content-Length': String(end - start + 1)
                });
                fs.createReadStream(source.filePath, { start, end }).on('error', () => res.destroy()).pipe(res);
                return;
            }
            res.status(200);
            res.set({ ...headers, 'Content-Length': String(total) });
            fs.createReadStream(source.filePath).on('error', () => res.destroy()).pipe(res);
        })
    );

    router.post(
        '/jobs/:id/output/init',
        asyncHandler(async (req, res) => {
            const data = parseBody(initOutputSchema, req.body);
            const result = encoders.initOutput(
                req.params.id,
                { size: data.size, sha256: data.sha256 },
                req.encoder.id,
                data.leaseToken
            );
            res.json(result);
        })
    );

    router.put(
        '/jobs/:id/output/chunk/:index',
        asyncHandler(async (req, res) => {
            const leaseToken = req.get('x-lease-token') || String(req.query.lease || '');
            const result = await encoders.putOutputChunk(
                req.params.id,
                req.params.index,
                req,
                req.encoder.id,
                leaseToken
            );
            res.json(result);
        })
    );

    router.post(
        '/jobs/:id/output/complete',
        asyncHandler(async (req, res) => {
            const leaseToken = (req.body && req.body.leaseToken) || req.get('x-lease-token') || String(req.query.lease || '');
            if (!leaseToken) throw new HttpError(400, 'VALIDATION_ERROR', 'Не указан токен аренды');
            const job = await encoders.completeOutput(req.params.id, req.encoder.id, leaseToken);
            res.json({ ok: true, job: { id: job.id, state: job.state } });
        })
    );

    return router;
}

module.exports = { createEncoderRouter };
