const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const { HttpError } = require('./errors');
const { createPublicRouter } = require('./routes/public');
const { createAdminRouter } = require('./routes/admin');
const { createEncoderRouter } = require('./routes/encoder');
const { getRequestIp } = require('./ip');

function createApp({
    config,
    db,
    auth,
    media,
    screenings,
    playback,
    presence,
    streamSlots = null,
    restrictions,
    bus,
    afisha,
    scheduler = null,
    encoders = null
}) {
    fs.mkdirSync(config.mediaDir, { recursive: true });
    fs.mkdirSync(path.join(config.mediaDir, 'afisha', 'posters'), { recursive: true });
    fs.mkdirSync(path.join(config.mediaDir, 'afisha', 'screenings'), { recursive: true });
    fs.mkdirSync(config.incomingDir, { recursive: true });

    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy !== undefined ? config.trustProxy : 'loopback');

    const allowedOrigins = Array.isArray(config.allowedOrigins) ? config.allowedOrigins : [config.publicOrigin];

    app.use((req, res, next) => {
        const origin = req.headers.origin;
        if (origin) {
            res.vary('Origin');
            if (allowedOrigins.includes(origin)) {
                res.setHeader('Access-Control-Allow-Origin', origin);
                res.setHeader('Access-Control-Allow-Credentials', 'true');
                if (req.method === 'OPTIONS') {
                    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
                    res.setHeader(
                        'Access-Control-Allow-Headers',
                        req.headers['access-control-request-headers'] || 'Content-Type, Authorization'
                    );
                    res.setHeader('Access-Control-Max-Age', '600');
                    return res.status(204).end();
                }
            }
        }
        next();
    });

    app.use(
        helmet({
            contentSecurityPolicy: {
                useDefaults: false,
                directives: {
                    defaultSrc: ["'self'"],
                    scriptSrc: ["'self'"],
                    scriptSrcAttr: ["'none'"],
                    styleSrc: ["'self'", "'unsafe-inline'"],
                    imgSrc: ["'self'", 'data:', 'blob:', ...allowedOrigins.filter((o) => /^https?:\/\//.test(o))],
                    mediaSrc: ["'self'", ...allowedOrigins.filter((o) => /^https?:\/\//.test(o))],
                    frameSrc: ["'self'", 'https:'],
                    connectSrc: ["'self'", 'ws:', 'wss:', ...allowedOrigins.filter((o) => /^https?:\/\//.test(o))],
                    fontSrc: ["'self'"],
                    objectSrc: ["'none'"],
                    baseUri: ["'self'"],
                    formAction: ["'self'"],
                    frameAncestors: ["'none'"],
                    upgradeInsecureRequests: config.secureCookies ? [] : null
                }
            },
            crossOriginEmbedderPolicy: false,
            crossOriginResourcePolicy: { policy: 'cross-origin' },
            referrerPolicy: { policy: 'no-referrer' },
            hsts: config.secureCookies ? { maxAge: 15552000, includeSubDomains: false } : false
        })
    );

    app.use(express.json({ limit: '1mb' }));
    app.use(cookieParser());

    app.get('/healthz', (req, res) => res.json({ ok: true, time: Date.now() }));
    app.get('/config.js', (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.type('application/javascript');
        res.send(`window.ITD_CONFIG = ${JSON.stringify({ apiBase: config.selfOrigin || '' })};\n`);
    });

    app.use('/api/encoder', createEncoderRouter({ config, encoders }));
    app.use('/api', createPublicRouter({ db, playback, screenings, auth, restrictions, afisha, streamSlots }));
    app.use(
        '/api/admin',
        createAdminRouter({
            db,
            config,
            auth,
            media,
            screenings,
            playback,
            presence,
            restrictions,
            bus,
            afisha,
            scheduler,
            encoders
        })
    );

    app.use(
        '/media',
        (req, res, next) => {
            if (auth.getAdminFromRequest(req)) return next();
            const now = Date.now();
            const ban = restrictions.getActiveBan(getRequestIp(req), now);
            if (ban) {
                return res.status(403).json({
                    error: {
                        code: 'IP_BANNED',
                        message: 'Доступ к видео ограничен администратором',
                        details: {
                            reason: ban.reason,
                            expiresAt: ban.expiresAt,
                            serverTimeMs: now
                        }
                    }
                });
            }
            return next();
        },
        express.static(config.mediaDir, {
            fallthrough: false,
            index: false,
            dotfiles: 'deny',
            acceptRanges: true,
            setHeaders: (res) => {
                res.setHeader('Cache-Control', 'private, max-age=3600');
            }
        })
    );

    app.get(['/admin', '/admin.html'], (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.set('X-Robots-Tag', 'noindex, nofollow');
        res.sendFile(path.join(config.publicDir, 'admin.html'));
    });
    app.get(['/schedule', '/schedule.html'], (req, res) => {
        res.sendFile(path.join(config.publicDir, 'schedule.html'));
    });
    app.get(['/queue', '/queue.html'], (req, res) => {
        res.set('Cache-Control', 'no-store');
        res.sendFile(path.join(config.publicDir, 'queue.html'));
    });

    app.use(
        express.static(config.publicDir, {
            index: 'index.html',
            dotfiles: 'ignore',
            setHeaders: (res) => {
                res.setHeader('Cache-Control', 'no-cache');
            }
        })
    );

    app.use('/api', (req, res) => {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Метод не найден' } });
    });

    app.use((req, res) => {
        res.status(404).type('text/plain; charset=utf-8').send('Страница не найдена');
    });

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        if (req._uploadTmpPath && !req._uploadCommitted) {
            try {
                fs.rmSync(req._uploadTmpPath, { force: true });
            } catch {
                // ignore
            }
        }
        if (err instanceof multer.MulterError) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(413).json({
                    error: { code: 'FILE_TOO_LARGE', message: 'Файл слишком большой для загрузки на сервер' }
                });
            }
            return res.status(400).json({
                error: { code: 'UPLOAD_ERROR', message: 'Ошибка загрузки файла' }
            });
        }
        if (err instanceof HttpError) {
            return res.status(err.status).json({
                error: { code: err.code, message: err.message, details: err.details }
            });
        }
        if (err && err.type === 'entity.too.large') {
            return res.status(413).json({
                error: { code: 'BODY_TOO_LARGE', message: 'Слишком большой запрос' }
            });
        }
        if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
            return res.status(400).json({
                error: { code: 'BAD_JSON', message: 'Некорректный JSON в запросе' }
            });
        }
        if (err && err.status === 404) {
            return res.status(404).json({
                error: { code: 'NOT_FOUND', message: 'Файл не найден' }
            });
        }
        console.error('[http] Необработанная ошибка:', err);
        return res.status(500).json({
            error: { code: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера' }
        });
    });

    return app;
}

module.exports = { createApp };
