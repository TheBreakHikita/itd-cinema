const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { HttpError, asyncHandler } = require('../errors');
const { getSettings, updateSettings } = require('../settings');
const { hashPassword, verifyPassword } = require('../auth');
const {
    loginSchema,
    mediaFieldsSchema,
    uploadInitSchema,
    mediaPatchSchema,
    adPatchSchema,
    adOrderSchema,
    youtubeSchema,
    mediaLinkSchema,
    afishaPosterCreateSchema,
    afishaPosterPatchSchema,
    screeningCreateSchema,
    screeningPatchSchema,
    screeningVisibilitySchema,
    settingsPatchSchema,
    passwordSchema,
    playbackStartSchema,
    seekSchema,
    restrictionSetSchema,
    restrictionIpOnlySchema,
    queueAddSchema,
    queueOrderSchema,
    encoderPatchSchema,
    formatZodError
} = require('../util/validation');
const { extractExtension } = require('../media');
const { detectSource, isYoutubeUrl } = require('../sources');
const { updateAd, reorderAds, getAdRow } = require('../ads');
const { MAX_POSTER_IMAGE_BYTES } = require('../afisha');
const { getRequestIp } = require('../ip');
const { listChatMessages, deleteChatMessage, clearChatMessages } = require('../chat');
const { listVisitors, deleteVisitor, clearVisitors } = require('../visitors');

function decodeOriginalName(name) {
    const raw = String(name || 'video');
    try {
        const decoded = Buffer.from(raw, 'latin1').toString('utf8');
        if (!decoded.includes('\uFFFD') && /[^\x00-\x7F]/.test(raw)) return decoded;
    } catch {
        // keep raw
    }
    return raw;
}

function parseId(value, label = 'Идентификатор') {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'BAD_ID', `${label} указан неверно`);
    return id;
}

function createAdminRouter({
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
    scheduler = null,
    encoders = null
}) {
    const router = express.Router();
    const dummyHashPromise = hashPassword('dummy-password-that-is-never-used');

    const loginLimiter = rateLimit({
        windowMs: config.loginWindowMs,
        limit: config.loginMaxAttempts,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (req, res) => {
            res.status(429).json({
                error: { code: 'RATE_LIMITED', message: 'Слишком много попыток входа. Попробуйте через минуту.' }
            });
        }
    });

    const storage = multer.diskStorage({
        destination: (req, file, cb) => {
            try {
                fs.mkdirSync(config.incomingDir, { recursive: true });
                cb(null, config.incomingDir);
            } catch (err) {
                cb(err);
            }
        },
        filename: (req, file, cb) => {
            const name = `${crypto.randomUUID()}.upload`;
            req._uploadTmpPath = path.join(config.incomingDir, name);
            cb(null, name);
        }
    });

    function trackUploadCleanup(req, res, next) {
        let started = false;
        const cleanup = () => {
            if (started || req._uploadCommitted) return;
            started = true;
            const tmp = req._uploadTmpPath;
            if (!tmp) return;
            let attempts = 0;
            const attempt = () => {
                if (req._uploadCommitted) return;
                try {
                    fs.rmSync(tmp, { force: true });
                } catch {
                    attempts += 1;
                    if (attempts < 6) setTimeout(attempt, 300);
                }
            };
            setTimeout(attempt, 250);
        };
        req.on('aborted', cleanup);
        res.on('close', () => {
            if (!res.writableEnded) cleanup();
        });
        next();
    }

    const upload = multer({
        storage,
        limits: {
            files: 1,
            fields: 10,
            fieldSize: 16 * 1024
        },
        fileFilter: (req, file, cb) => {
            const name = decodeOriginalName(file.originalname);
            if (!extractExtension(name)) {
                cb(new HttpError(400, 'BAD_FILE_TYPE', 'Недопустимый формат видеофайла'));
                return;
            }
            cb(null, true);
        }
    });

    const posterUpload = multer({
        storage: multer.memoryStorage(),
        limits: {
            fileSize: MAX_POSTER_IMAGE_BYTES,
            files: 1,
            fields: 10,
            fieldSize: 16 * 1024
        }
    });

    const uploadChunkBytes = config.uploadChunkBytes;
    const uploadSessionTtlMs = 24 * 60 * 60 * 1000;
    const uploadIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const uploadChunksRoot = path.join(config.incomingDir, 'chunks');

    function uploadSessionDir(uploadId) {
        if (!uploadIdPattern.test(String(uploadId || ''))) {
            throw new HttpError(400, 'BAD_UPLOAD_ID', 'Некорректный идентификатор загрузки');
        }
        const dir = path.join(uploadChunksRoot, uploadId);
        if (!dir.startsWith(uploadChunksRoot + path.sep)) {
            throw new HttpError(400, 'BAD_UPLOAD_ID', 'Некорректный идентификатор загрузки');
        }
        return dir;
    }

    function readUploadSession(uploadId, adminId) {
        const dir = uploadSessionDir(uploadId);
        let meta;
        try {
            meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
        } catch {
            throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'Загрузка не найдена или истекла. Начните загрузку заново.');
        }
        if (!meta || meta.adminId !== adminId) {
            throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'Загрузка не найдена или истекла. Начните загрузку заново.');
        }
        return { dir, meta };
    }

    function removeUploadSession(uploadId) {
        try {
            fs.rmSync(uploadSessionDir(uploadId), { recursive: true, force: true });
        } catch {
            // ignore cleanup errors
        }
    }

    function pruneUploadSessions() {
        let entries;
        try {
            entries = fs.readdirSync(uploadChunksRoot, { withFileTypes: true });
        } catch {
            return;
        }
        const cutoff = Date.now() - uploadSessionTtlMs;
        for (const entry of entries) {
            if (!entry.isDirectory() || !uploadIdPattern.test(entry.name)) continue;
            const dir = path.join(uploadChunksRoot, entry.name);
            try {
                if (fs.statSync(path.join(dir, 'meta.json')).mtimeMs < cutoff) {
                    fs.rmSync(dir, { recursive: true, force: true });
                }
            } catch {
                // ignore
            }
        }
    }

    function uploadChunkPath(dir, index) {
        return path.join(dir, `${String(index).padStart(6, '0')}.part`);
    }

    function receiveChunk(req, targetPath, expectedSize) {
        const tmpPath = `${targetPath}.tmp-${crypto.randomUUID()}`;
        return new Promise((resolve, reject) => {
            const out = fs.createWriteStream(tmpPath);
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
                    fs.rmSync(tmpPath, { force: true });
                } catch {
                    // ignore
                }
                reject(err);
            };
            out.on('error', fail);
            req.on('error', fail);
            req.on('aborted', () => fail(new HttpError(400, 'UPLOAD_ABORTED', 'Загрузка прервана')));
            req.on('data', (chunk) => {
                if (settled) return;
                received += chunk.length;
                if (received > expectedSize) {
                    req.pause();
                    fail(new HttpError(413, 'CHUNK_TOO_LARGE', 'Часть файла больше ожидаемого размера'));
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
                if (received !== expectedSize) {
                    fail(new HttpError(400, 'BAD_CHUNK_SIZE', 'Часть файла имеет неверный размер'));
                    return;
                }
                out.end(() => {
                    if (settled) return;
                    try {
                        fs.rmSync(targetPath, { force: true });
                        fs.renameSync(tmpPath, targetPath);
                        settled = true;
                        resolve();
                    } catch (err) {
                        fail(err);
                    }
                });
            });
        });
    }

    function appendFileToStream(out, filePath) {
        return new Promise((resolve, reject) => {
            const rs = fs.createReadStream(filePath);
            let settled = false;
            const onOutError = (err) => {
                if (settled) return;
                settled = true;
                rs.destroy();
                reject(err);
            };
            const onRsError = (err) => {
                if (settled) return;
                settled = true;
                out.removeListener('error', onOutError);
                reject(err);
            };
            out.once('error', onOutError);
            rs.once('error', onRsError);
            rs.once('close', () => {
                if (settled) return;
                settled = true;
                out.removeListener('error', onOutError);
                resolve();
            });
            rs.pipe(out, { end: false });
        });
    }

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    router.use(auth.requireSameOrigin);

    router.post(
        '/login',
        loginLimiter,
        asyncHandler(async (req, res) => {
            const parsed = loginSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const { username, password } = parsed.data;
            const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
            let valid = false;
            if (admin) {
                valid = await verifyPassword(password, admin.password_hash);
            } else {
                await verifyPassword(password, await dummyHashPromise);
            }
            if (!admin || !valid) {
                throw new HttpError(401, 'BAD_CREDENTIALS', 'Неверный логин или пароль');
            }
            const { token } = auth.createSession(admin.id);
            auth.setSessionCookie(res, token);
            res.json({ ok: true, token, admin: { id: admin.id, username: admin.username } });
        })
    );

    router.post(
        '/logout',
        asyncHandler(async (req, res) => {
            const token = auth.getTokenFromRequest(req);
            auth.destroySessionByToken(token);
            auth.clearSessionCookie(res);
            res.json({ ok: true });
        })
    );

    router.use(auth.requireAdmin);

    router.get('/me', (req, res) => {
        res.json({ admin: req.admin, serverTimeMs: Date.now() });
    });

    router.get('/state', (req, res) => {
        const now = Date.now();
        restrictions.purgeExpired(now);
        const usage = media.diskUsage ? media.diskUsage(config.dataDir) : null;
        res.json({
            serverTimeMs: now,
            admin: req.admin,
            adminIp: getRequestIp(req),
            settings: getSettings(db),
            playback: playback.getSnapshot(now),
            users: presence.list(),
            restrictions: restrictions.listActive(now),
            media: media.listMedia(),
            intros: media.listIntros ? media.listIntros() : [],
            ads: media.listAds ? media.listAds() : [],
            storage: {
                totalBytes: usage ? usage.totalBytes : null,
                freeBytes: usage ? usage.freeBytes : null,
                usedBytes: usage ? usage.usedBytes : null,
                minFreeBytes: config.minFreeDiskMb * 1024 * 1024
            },
            screenings: screenings.listAll(),
            queue: screenings.listQueue(),
            encoders: encoders ? encoders.listEncoders(now) : [],
            afishaPosters: afisha ? afisha.listPosters() : [],
            chatMessages: listChatMessages(db, 200, { includeIp: true })
        });
    });

    router.get('/settings', (req, res) => {
        res.json({ settings: getSettings(db) });
    });

    router.patch(
        '/settings',
        asyncHandler(async (req, res) => {
            const parsed = settingsPatchSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const introIdsToCheck =
                parsed.data.introMediaIds !== undefined
                    ? parsed.data.introMediaIds
                    : parsed.data.introMediaId
                      ? [parsed.data.introMediaId]
                      : [];
            for (const introId of introIdsToCheck) {
                const intro = media.getMediaRow(introId);
                if (!intro || intro.kind !== 'intro') {
                    throw new HttpError(400, 'BAD_INTRO', 'Выбранное видео не найдено среди вступлений');
                }
                if (intro.status !== 'ready' || !(Number(intro.duration_sec) > 0)) {
                    throw new HttpError(409, 'INTRO_NOT_READY', 'Видео перед показом ещё не готово');
                }
            }
            let settings = updateSettings(db, parsed.data);
            if (encoders && parsed.data.externalEncodingEnabled !== undefined) {
                settings = encoders.setExternalEnabled(parsed.data.externalEncodingEnabled);
            }
            bus.emit('settings:changed');
            res.json({ settings });
        })
    );

    router.post(
        '/password',
        asyncHandler(async (req, res) => {
            const parsed = passwordSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const adminRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
            if (!adminRow) throw new HttpError(401, 'UNAUTHORIZED', 'Администратор не найден');
            const ok = await verifyPassword(parsed.data.currentPassword, adminRow.password_hash);
            if (!ok) throw new HttpError(400, 'BAD_PASSWORD', 'Неверный текущий пароль');
            const newHash = await hashPassword(parsed.data.newPassword);
            db.prepare('UPDATE admins SET password_hash = ?, updated_at = ? WHERE id = ?').run(
                newHash,
                Date.now(),
                adminRow.id
            );
            const token = auth.getTokenFromRequest(req);
            auth.destroyOtherSessions(adminRow.id, token);
            res.json({ ok: true });
        })
    );

    // --- Внешние кодировщики ---
    router.get('/encoders', (req, res) => {
        res.json({ encoders: encoders ? encoders.listEncoders() : [] });
    });

    router.post(
        '/encoders/pairing-code',
        asyncHandler(async (req, res) => {
            if (!encoders) throw new HttpError(503, 'ENCODERS_DISABLED', 'Сервис кодировщиков недоступен');
            const result = encoders.createPairingCode();
            bus.emit('admin:refresh');
            res.status(201).json(result);
        })
    );

    router.patch(
        '/encoders/:id',
        asyncHandler(async (req, res) => {
            if (!encoders) throw new HttpError(503, 'ENCODERS_DISABLED', 'Сервис кодировщиков недоступен');
            const id = parseId(req.params.id);
            const parsed = encoderPatchSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = encoders.setEncoderEnabled(id, parsed.data.enabled);
            bus.emit('admin:refresh');
            res.json({ item });
        })
    );

    router.delete(
        '/encoders/:id',
        asyncHandler(async (req, res) => {
            if (!encoders) throw new HttpError(503, 'ENCODERS_DISABLED', 'Сервис кодировщиков недоступен');
            const id = parseId(req.params.id);
            encoders.revokeEncoder(id);
            bus.emit('admin:refresh');
            res.json({ ok: true });
        })
    );

    // --- Медиатека ---
    router.get('/media', (req, res) => {
        res.json({ media: media.listMedia() });
    });

    router.post(
        '/media/upload',
        trackUploadCleanup,
        upload.single('file'),
        asyncHandler(async (req, res) => {
            const file = req.file;
            if (!file) throw new HttpError(400, 'NO_FILE', 'Выберите видеофайл для загрузки');
            try {
                const parsed = mediaFieldsSchema.safeParse(req.body || {});
                if (!parsed.success) {
                    throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
                }
                const originalName = decodeOriginalName(file.originalname);
                const extension = extractExtension(originalName);
                const item = media.createUploaded({
                    filePath: file.path,
                    originalName,
                    extension,
                    kind: parsed.data.kind || 'movie',
                    fields: {
                        title: parsed.data.title || '',
                        genre: parsed.data.genre || '',
                        description: parsed.data.description || '',
                        emoji: parsed.data.emoji || '',
                        nickname: parsed.data.nickname || '',
                        linkUrl: parsed.data.linkUrl || '',
                        remotePriority: Boolean(parsed.data.remotePriority)
                    },
                    sizeBytes: file.size
                });
                req._uploadCommitted = true;
                bus.emit('admin:refresh');
                res.status(201).json({ item });
            } catch (err) {
                req._uploadCommitted = true;
                try {
                    fs.rmSync(file.path, { force: true });
                } catch {
                    // ignore
                }
                throw err;
            }
        })
    );

    router.post(
        '/media/upload/init',
        asyncHandler(async (req, res) => {
            pruneUploadSessions();
            const parsed = uploadInitSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const { name, size, kind, title, genre, description, emoji, nickname, linkUrl, remotePriority } =
                parsed.data;
            const originalName = decodeOriginalName(name);
            const extension = extractExtension(originalName);
            if (!extension) {
                throw new HttpError(400, 'BAD_FILE_TYPE', 'Недопустимый формат видеофайла');
            }
            media.assertDiskSpace(size);
            const uploadId = crypto.randomUUID();
            const dir = uploadSessionDir(uploadId);
            fs.mkdirSync(dir, { recursive: true });
            const totalChunks = Math.max(1, Math.ceil(size / uploadChunkBytes));
            const meta = {
                uploadId,
                adminId: req.admin.id,
                originalName,
                extension,
                kind: kind || 'movie',
                size,
                chunkSize: uploadChunkBytes,
                totalChunks,
                fields: {
                    title: title || '',
                    genre: genre || '',
                    description: description || '',
                    emoji: emoji || '',
                    nickname: nickname || '',
                    linkUrl: linkUrl || '',
                    remotePriority: Boolean(remotePriority)
                },
                createdAt: Date.now()
            };
            fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
            res.status(201).json({ uploadId, chunkSize: uploadChunkBytes, totalChunks });
        })
    );

    router.put(
        '/media/upload/:uploadId/chunk/:index',
        asyncHandler(async (req, res) => {
            const { dir, meta } = readUploadSession(req.params.uploadId, req.admin.id);
            const index = Number(req.params.index);
            if (!Number.isInteger(index) || index < 0 || index >= meta.totalChunks) {
                throw new HttpError(400, 'BAD_CHUNK_INDEX', 'Неверный номер части файла');
            }
            const expectedSize = Math.min(meta.chunkSize, meta.size - index * meta.chunkSize);
            const contentLength = Number(req.headers['content-length']);
            if (!Number.isFinite(contentLength) || contentLength !== expectedSize) {
                throw new HttpError(400, 'BAD_CHUNK_SIZE', 'Часть файла имеет неверный размер');
            }
            await receiveChunk(req, uploadChunkPath(dir, index), expectedSize);
            res.json({ ok: true, index, size: expectedSize });
        })
    );

    router.post(
        '/media/upload/:uploadId/complete',
        asyncHandler(async (req, res) => {
            const { dir, meta } = readUploadSession(req.params.uploadId, req.admin.id);
            const parts = [];
            let total = 0;
            for (let index = 0; index < meta.totalChunks; index += 1) {
                const partPath = uploadChunkPath(dir, index);
                const expectedSize = Math.min(meta.chunkSize, meta.size - index * meta.chunkSize);
                let stat;
                try {
                    stat = fs.statSync(partPath);
                } catch {
                    throw new HttpError(
                        409,
                        'UPLOAD_INCOMPLETE',
                        `Не хватает части ${index + 1} из ${meta.totalChunks}`
                    );
                }
                if (!stat.isFile() || stat.size !== expectedSize) {
                    throw new HttpError(409, 'UPLOAD_INCOMPLETE', `Часть ${index + 1} загружена не полностью`);
                }
                parts.push(partPath);
                total += stat.size;
            }
            if (total !== meta.size) {
                throw new HttpError(409, 'UPLOAD_INCOMPLETE', 'Размер загруженного файла не совпадает');
            }
            const finalPath = path.join(config.incomingDir, `${crypto.randomUUID()}.upload`);
            const out = fs.createWriteStream(finalPath);
            try {
                for (const partPath of parts) {
                    await appendFileToStream(out, partPath);
                    try {
                        fs.rmSync(partPath, { force: true });
                    } catch {
                        // ignore cleanup errors
                    }
                }
                await new Promise((resolve, reject) => {
                    out.once('error', reject);
                    out.end(resolve);
                });
                const stat = fs.statSync(finalPath);
                if (stat.size !== meta.size) {
                    throw new HttpError(409, 'UPLOAD_INCOMPLETE', 'Не удалось собрать файл');
                }
                let item;
                try {
                    item = media.createUploaded({
                        filePath: finalPath,
                        originalName: meta.originalName,
                        extension: meta.extension,
                        kind: meta.kind || 'movie',
                        fields: meta.fields || {},
                        sizeBytes: meta.size
                    });
                } catch (err) {
                    try {
                        fs.rmSync(finalPath, { force: true });
                    } catch {
                        // ignore
                    }
                    throw err;
                }
                removeUploadSession(req.params.uploadId);
                bus.emit('admin:refresh');
                res.status(201).json({ item });
            } catch (err) {
                try {
                    out.destroy();
                } catch {
                    // ignore
                }
                try {
                    fs.rmSync(finalPath, { force: true });
                } catch {
                    // ignore
                }
                removeUploadSession(req.params.uploadId);
                throw err;
            }
        })
    );

    router.delete(
        '/media/upload/:uploadId',
        asyncHandler(async (req, res) => {
            const dir = uploadSessionDir(req.params.uploadId);
            let meta = null;
            try {
                meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
            } catch {
                meta = null;
            }
            if (meta && meta.adminId !== req.admin.id) {
                throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'Загрузка не найдена или истекла. Начните загрузку заново.');
            }
            removeUploadSession(req.params.uploadId);
            res.json({ ok: true });
        })
    );

    router.post(
        '/media/youtube',
        asyncHandler(async (req, res) => {
            const parsed = youtubeSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            if (!isYoutubeUrl(parsed.data.url)) {
                throw new HttpError(400, 'YOUTUBE_URL', 'Ссылка должна вести на youtube.com или youtu.be');
            }
            const item = media.createYoutube({
                url: parsed.data.url,
                title: parsed.data.title || '',
                genre: parsed.data.genre || '',
                description: parsed.data.description || ''
            });
            bus.emit('admin:refresh');
            res.status(201).json({ item });
        })
    );

    router.post(
        '/media/link',
        asyncHandler(async (req, res) => {
            const parsed = mediaLinkSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const detected = await detectSource(parsed.data.url);
            let item;
            if (detected.sourceType === 'youtube') {
                item = media.createYoutube({
                    url: detected.url,
                    title: parsed.data.title || '',
                    genre: parsed.data.genre || '',
                    description: parsed.data.description || ''
                });
            } else if (detected.sourceType === 'vk' || detected.sourceType === 'rutube') {
                item = media.createExternal({
                    sourceType: detected.sourceType,
                    url: detected.url,
                    meta: detected.meta,
                    title: parsed.data.title || '',
                    genre: parsed.data.genre || '',
                    description: parsed.data.description || ''
                });
            } else {
                item = media.createEmbed({
                    sourceType: detected.sourceType,
                    url: detected.url,
                    meta: detected.meta,
                    title: parsed.data.title || '',
                    genre: parsed.data.genre || '',
                    description: parsed.data.description || ''
                });
            }
            bus.emit('admin:refresh');
            res.status(201).json({ item, sourceType: detected.sourceType, provider: detected.provider });
        })
    );

    router.patch(
        '/media/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const parsed = mediaPatchSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = media.updateMedia(id, parsed.data);
            bus.emit('admin:refresh');
            bus.emit('schedule:changed');
            res.json({ item });
        })
    );

    router.post(
        '/media/:id/retry',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const item = media.retryMedia(id);
            bus.emit('admin:refresh');
            res.json({ item });
        })
    );

    router.post(
        '/media/:id/cancel',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const result = media.cancelMedia(id);
            bus.emit('admin:refresh');
            res.status(result.removed ? 200 : 202).json({ ok: true, ...result });
        })
    );

    router.delete(
        '/media/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const row = media.getMediaRow(id);
            media.deleteMedia(id);
            if (row && row.kind === 'intro') {
                const currentSettings = getSettings(db);
                const selectedIntros = Array.isArray(currentSettings.introMediaIds)
                    ? currentSettings.introMediaIds
                    : [];
                if (selectedIntros.includes(id)) {
                    updateSettings(db, {
                        introMediaIds: selectedIntros.filter((introId) => introId !== id)
                    });
                    bus.emit('settings:changed');
                }
            }
            bus.emit('admin:refresh');
            bus.emit('schedule:changed');
            res.json({ ok: true });
        })
    );

    // --- Реклама перед показом ---
    router.patch(
        '/ads/order',
        asyncHandler(async (req, res) => {
            const parsed = adOrderSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            reorderAds(db, parsed.data.ids);
            bus.emit('admin:refresh');
            res.json({ ads: media.listAds ? media.listAds() : [] });
        })
    );

    router.patch(
        '/ads/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id, 'Идентификатор рекламы');
            const parsed = adPatchSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            if (!getAdRow(db, id)) throw new HttpError(404, 'AD_NOT_FOUND', 'Реклама не найдена');
            updateAd(db, id, parsed.data);
            bus.emit('admin:refresh');
            const ads = media.listAds ? media.listAds() : [];
            res.json({ item: ads.find((ad) => ad.adId === id) || null, ads });
        })
    );

    // --- Афиша без фильма ---
    router.get('/afisha-posters', (req, res) => {
        res.json({ posters: afisha.listPosters() });
    });

    router.post(
        '/afisha-posters',
        posterUpload.single('image'),
        asyncHandler(async (req, res) => {
            const parsed = afishaPosterCreateSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = afisha.createPoster({
                title: parsed.data.title,
                description: parsed.data.description || '',
                image: req.file
            });
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.status(201).json({ item });
        })
    );

    router.patch(
        '/afisha-posters/:id',
        posterUpload.single('image'),
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const parsed = afishaPosterPatchSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = afisha.updatePoster(id, {
                title: parsed.data.title,
                description: parsed.data.description,
                image: req.file
            });
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ item });
        })
    );

    router.delete(
        '/afisha-posters/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            afisha.deletePoster(id);
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ ok: true });
        })
    );

    // --- Расписание ---
    router.get('/screenings', (req, res) => {
        res.json({ screenings: screenings.listAll(), queue: screenings.listQueue() });
    });

    router.post(
        '/screenings',
        asyncHandler(async (req, res) => {
            const parsed = screeningCreateSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = screenings.create(parsed.data);
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.status(201).json({ item });
        })
    );

    router.post(
        '/queue',
        asyncHandler(async (req, res) => {
            const parsed = queueAddSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = screenings.enqueue({
                mediaId: parsed.data.mediaId,
                afterScreeningId: parsed.data.afterScreeningId || null
            });
            if (scheduler) scheduler.check();
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.status(201).json({ item, playback: playback.getSnapshot() });
        })
    );

    router.patch(
        '/queue/order',
        asyncHandler(async (req, res) => {
            const parsed = queueOrderSchema.safeParse(req.body || {});
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const queue = screenings.reorderQueue(parsed.data.ids);
            if (scheduler) scheduler.check();
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ queue, playback: playback.getSnapshot() });
        })
    );

    router.patch(
        '/screenings/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const parsed = screeningPatchSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = screenings.update(id, parsed.data);
            if (scheduler) scheduler.check();
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ item });
        })
    );

    router.delete(
        '/screenings/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            screenings.remove(id);
            if (scheduler) scheduler.check();
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ ok: true });
        })
    );

    router.patch(
        '/screenings/:id/visibility',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const parsed = screeningVisibilitySchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const item = screenings.setHiddenFromPublic(id, parsed.data.hidden);
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ item });
        })
    );

    router.post(
        '/screenings/:id/poster',
        posterUpload.single('image'),
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            afisha.setScreeningPoster(id, req.file);
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ item: screenings.getScreening(id) });
        })
    );

    router.delete(
        '/screenings/:id/poster',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            afisha.removeScreeningPoster(id);
            bus.emit('schedule:changed');
            bus.emit('admin:refresh');
            res.json({ item: screenings.getScreening(id) });
        })
    );

    router.post(
        '/screenings/:id/start',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const item = screenings.getScreening(id);
            if (!item) throw new HttpError(404, 'SCREENING_NOT_FOUND', 'Сеанс не найден');
            if (!item.mediaId) {
                throw new HttpError(409, 'SCREENING_NO_MEDIA', 'Сначала прикрепите готовый фильм');
            }
            if (!['scheduled', 'missed'].includes(item.status)) {
                throw new HttpError(409, 'SCREENING_NOT_STARTABLE', 'Этот сеанс нельзя запустить');
            }
            const snapshot = playback.start({ mediaId: item.mediaId, screeningId: item.id });
            res.json({ playback: snapshot, item: screenings.getScreening(id) });
        })
    );

    // --- Управление показом ---
    router.post(
        '/playback/start',
        asyncHandler(async (req, res) => {
            const parsed = playbackStartSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const snapshot = playback.start({
                mediaId: parsed.data.mediaId,
                screeningId: parsed.data.screeningId || null
            });
            res.json({ playback: snapshot });
        })
    );

    router.post('/playback/pause', (req, res) => {
        res.json({ playback: playback.pause() });
    });

    router.post('/playback/resume', (req, res) => {
        res.json({ playback: playback.resume() });
    });

    router.post(
        '/playback/seek',
        asyncHandler(async (req, res) => {
            const parsed = seekSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            res.json({ playback: playback.seek(parsed.data.positionSec) });
        })
    );

    router.post('/playback/end', (req, res) => {
        playback.finish();
        res.json({ playback: playback.getSnapshot() });
    });

    // --- Ограничения по IP ---
    router.post(
        '/restrictions/mute',
        asyncHandler(async (req, res) => {
            const parsed = restrictionSetSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const restriction = restrictions.setMute(parsed.data.ip, {
                reason: parsed.data.reason,
                durationMinutes: parsed.data.durationMinutes
            });
            bus.emit('restrictions:changed', { ip: parsed.data.ip });
            bus.emit('admin:refresh');
            res.status(201).json({ restriction });
        })
    );

    router.post(
        '/restrictions/unmute',
        asyncHandler(async (req, res) => {
            const parsed = restrictionIpOnlySchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const removed = restrictions.clearMute(parsed.data.ip);
            bus.emit('restrictions:changed', { ip: parsed.data.ip });
            bus.emit('admin:refresh');
            res.json({ ok: true, removed });
        })
    );

    router.post(
        '/restrictions/ban',
        asyncHandler(async (req, res) => {
            const parsed = restrictionSetSchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const restriction = restrictions.setBan(parsed.data.ip, {
                reason: parsed.data.reason,
                durationMinutes: parsed.data.durationMinutes
            });
            bus.emit('restrictions:changed', { ip: parsed.data.ip });
            bus.emit('admin:refresh');
            res.status(201).json({ restriction });
        })
    );

    router.post(
        '/restrictions/unban',
        asyncHandler(async (req, res) => {
            const parsed = restrictionIpOnlySchema.safeParse(req.body);
            if (!parsed.success) {
                throw new HttpError(400, 'VALIDATION_ERROR', formatZodError(parsed.error));
            }
            const removed = restrictions.clearBan(parsed.data.ip);
            bus.emit('restrictions:changed', { ip: parsed.data.ip });
            bus.emit('admin:refresh');
            res.json({ ok: true, removed });
        })
    );

    // --- Сохранённые пользователи ---
    router.get('/visitors', (req, res) => {
        const onlineIps = new Set((presence.list() || []).map((user) => user.ip).filter(Boolean));
        const data = listVisitors(db, {
            search: String(req.query.search || ''),
            limit: req.query.limit,
            offset: req.query.offset,
            onlineIps
        });
        res.json(data);
    });

    router.delete(
        '/visitors/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const removed = deleteVisitor(db, id);
            if (!removed) throw new HttpError(404, 'VISITOR_NOT_FOUND', 'Пользователь не найден');
            bus.emit('admin:refresh');
            res.json({ ok: true });
        })
    );

    router.post('/visitors/clear', (req, res) => {
        const removed = clearVisitors(db);
        bus.emit('admin:refresh');
        res.json({ ok: true, removed });
    });

    // --- Чат ---
    router.get('/chat/messages', (req, res) => {
        const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 200));
        res.json({ messages: listChatMessages(db, limit, { includeIp: true }) });
    });

    router.delete(
        '/chat/messages/:id',
        asyncHandler(async (req, res) => {
            const id = parseId(req.params.id);
            const removed = deleteChatMessage(db, id);
            if (!removed) throw new HttpError(404, 'MESSAGE_NOT_FOUND', 'Сообщение не найдено');
            bus.emit('chat:deleted', { id });
            bus.emit('admin:refresh');
            res.json({ ok: true });
        })
    );

    router.post('/chat/clear', (req, res) => {
        const removed = clearChatMessages(db);
        bus.emit('chat:cleared');
        res.json({ ok: true, removed });
    });

    return router;
}

module.exports = { createAdminRouter, isYoutubeUrl, decodeOriginalName, parseId };
