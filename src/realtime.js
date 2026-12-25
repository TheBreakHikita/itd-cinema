const { Server } = require('socket.io');
const { getSettings, getPublicSettings } = require('./settings');
const { addChatMessage, maskBannedWords, trimChatHistory, checkChatFilters } = require('./chat');
const { recordVisitor } = require('./visitors');
const { getSocketIp } = require('./ip');
const { registerSchema, chatMessageSchema } = require('./util/validation');

function banPayload(ban, now) {
    return {
        code: 'IP_BANNED',
        message: 'Доступ к кинотеатру ограничен администратором',
        reason: ban.reason,
        expiresAt: ban.expiresAt,
        serverTimeMs: now
    };
}

function attachRealtime({ server, db, config, auth, presence, restrictions, bus, streamSlots }) {
    const allowedOrigins = Array.isArray(config.allowedOrigins) ? config.allowedOrigins : [config.publicOrigin];
    const io = new Server(server, {
        serveClient: true,
        cors: {
            origin: allowedOrigins,
            credentials: true
        },
        allowRequest: (req, callback) => {
            const origin = req.headers && req.headers.origin;
            if (origin && !allowedOrigins.includes(origin)) {
                return callback('Origin not allowed', false);
            }
            return callback(null, true);
        },
        maxHttpBufferSize: 1e6
    });

    io.use((socket, next) => {
        const token = socket.handshake.auth && socket.handshake.auth.token;
        const admin =
            auth.getAdminFromToken(token) ||
            auth.getAdminFromCookieHeader(socket.handshake.headers.cookie);
        socket.data.admin = admin || null;
        socket.data.ip = getSocketIp(socket);
        if (!admin) {
            const now = Date.now();
            const ban = restrictions.getActiveBan(socket.data.ip, now);
            if (ban) {
                const err = new Error(banPayload(ban, now).message);
                err.data = banPayload(ban, now);
                return next(err);
            }
        }
        return next();
    });

    function emitUsers() {
        const users = presence.list();
        io.to('admins').emit('admin:users', users);
        io.emit('presence:count', users.length);
    }

    function emitRestrictionForIp(ip) {
        const now = Date.now();
        const state = restrictions.getActiveForIp(ip, now);
        for (const socket of io.sockets.sockets.values()) {
            if (socket.data.admin) continue;
            if (socket.data.ip !== ip) continue;
            socket.emit('restriction:updated', state);
            if (state.banned) {
                setTimeout(() => {
                    try {
                        socket.disconnect(true);
                    } catch {
                        // ignore
                    }
                }, 200);
            }
        }
    }

    io.on('connection', (socket) => {
        if (socket.data.admin) socket.join('admins');
        socket.data.nickname = null;
        socket.data.emoji = null;
        socket.data.lastChatAt = 0;
        socket.data.lastChatText = '';

        socket.on('clock:sync', (arg, maybeCb) => {
            const cb = typeof arg === 'function' ? arg : maybeCb;
            if (typeof cb === 'function') cb({ serverTime: Date.now() });
        });

        socket.on('stream:acquire', (payload, ack) => {
            const respond = typeof ack === 'function' ? ack : () => {};
            if (!streamSlots) {
                respond({ ok: true });
                return;
            }
            const now = Date.now();
            if (!socket.data.admin) {
                const ban = restrictions.getActiveBan(socket.data.ip, now);
                if (ban) {
                    respond({ ok: false, code: 'IP_BANNED', error: banPayload(ban, now).message, ...banPayload(ban, now) });
                    return;
                }
            }
            const settings = getSettings(db);
            const result = streamSlots.acquire({
                socketId: socket.id,
                ip: socket.data.ip || getSocketIp(socket),
                isAdmin: Boolean(socket.data.admin),
                settings,
                now
            });
            if (result.ok) {
                respond({
                    ok: true,
                    viewers: result.viewers,
                    viewerLimit: result.viewerLimit,
                    ipViewers: result.ipViewers,
                    ipViewerLimit: result.ipViewerLimit
                });
                return;
            }
            const message =
                result.code === 'VIEWER_LIMIT'
                    ? 'Зал заполнен. Вы отправлены в очередь.'
                    : 'С вашего IP уже открыто слишком много трансляций.';
            respond({
                ok: false,
                code: result.code || 'VIEWER_LIMIT',
                error: message,
                viewers: result.viewers,
                viewerLimit: result.viewerLimit,
                ipViewers: result.ipViewers,
                ipViewerLimit: result.ipViewerLimit
            });
        });

        socket.on('stream:release', (payload, ack) => {
            const respond = typeof ack === 'function' ? ack : () => {};
            if (streamSlots) streamSlots.release(socket.id);
            respond({ ok: true });
        });

        socket.on('user:join', (payload, ack) => {
            const respond = typeof ack === 'function' ? ack : () => {};
            if (!socket.data.admin) {
                const now = Date.now();
                const ban = restrictions.getActiveBan(socket.data.ip, now);
                if (ban) {
                    respond({ ok: false, ...banPayload(ban, now) });
                    return;
                }
            }
            const parsed = registerSchema.safeParse(typeof payload === 'string' ? { nickname: payload } : payload);
            if (!parsed.success) {
                const firstIssue = parsed.error.issues && parsed.error.issues[0];
                respond({
                    ok: false,
                    error: (firstIssue && firstIssue.message) || 'Ник должен быть от 1 до 32 символов'
                });
                return;
            }
            socket.data.nickname = parsed.data.nickname;
            socket.data.emoji = parsed.data.emoji || null;
            presence.add(socket.id, {
                nickname: socket.data.nickname,
                emoji: socket.data.emoji,
                ip: socket.data.ip || getSocketIp(socket),
                browser: String(socket.handshake.headers['user-agent'] || '').slice(0, 500),
                connectedAt: Date.now()
            });
            try {
                recordVisitor(db, {
                    ip: socket.data.ip || getSocketIp(socket),
                    nickname: socket.data.nickname,
                    emoji: socket.data.emoji,
                    userAgent: String(socket.handshake.headers['user-agent'] || ''),
                    now: Date.now()
                });
            } catch {
                // История пользователей не должна мешать входу в зал.
            }
            emitUsers();
            const response = { ok: true, nickname: socket.data.nickname };
            if (socket.data.emoji) response.emoji = socket.data.emoji;
            respond(response);
        });

        socket.on('chat:send', (payload, ack) => {
            const respond = typeof ack === 'function' ? ack : () => {};
            if (!socket.data.nickname) {
                respond({ ok: false, error: 'Сначала войдите в зал' });
                return;
            }
            const now = Date.now();
            if (!socket.data.admin) {
                const mute = restrictions.getActiveMute(socket.data.ip, now);
                if (mute) {
                    respond({
                        ok: false,
                        code: 'MUTED',
                        error: `Вам выдан мут: ${mute.reason}`,
                        restriction: { muted: mute, serverTimeMs: now }
                    });
                    return;
                }
            }
            const settings = getSettings(db);
            if (!settings.chatEnabled) {
                respond({ ok: false, error: 'Чат временно отключён администратором.' });
                return;
            }
            const parsed = chatMessageSchema.safeParse(payload);
            if (!parsed.success) {
                respond({ ok: false, error: 'Сообщение должно быть от 1 до 500 символов' });
                return;
            }
            const filtered = checkChatFilters(parsed.data.text, settings, {
                previousText: socket.data.lastChatText,
                previousAt: socket.data.lastChatAt,
                now
            });
            if (filtered) {
                respond({ ok: false, ...filtered });
                return;
            }
            const interval = Math.max(1000, settings.chatSlowModeSec * 1000);
            if (socket.data.lastChatAt && now - socket.data.lastChatAt < interval) {
                const wait = Math.ceil((interval - (now - socket.data.lastChatAt)) / 1000);
                respond({ ok: false, error: `Слишком часто. Подождите ${wait} с.` });
                return;
            }
            const text = maskBannedWords(parsed.data.text, settings.bannedWords);
            const authorIp = socket.data.ip || getSocketIp(socket);
            socket.data.lastChatAt = now;
            socket.data.lastChatText = parsed.data.text;
            const message = addChatMessage(db, {
                nickname: socket.data.nickname,
                emoji: socket.data.emoji,
                ip: authorIp,
                text,
                createdAt: now
            });
            try {
                recordVisitor(db, {
                    ip: authorIp,
                    nickname: socket.data.nickname,
                    emoji: socket.data.emoji,
                    userAgent: String(socket.handshake.headers['user-agent'] || ''),
                    now
                });
            } catch {
                // ignore visitor history errors
            }
            if (message.id % 200 === 0) trimChatHistory(db, 1000);
            bus.emit('chat:message', message);
            respond({ ok: true, message });
        });

        socket.on('disconnect', () => {
            if (streamSlots) streamSlots.release(socket.id);
            if (socket.data.nickname) {
                presence.remove(socket.id);
                emitUsers();
            }
        });
    });

    bus.on('playback:changed', (snapshot) => {
        io.emit('playback:state', snapshot);
    });
    bus.on('schedule:changed', () => {
        io.emit('schedule:changed');
    });
    bus.on('settings:changed', () => {
        if (streamSlots) {
            const settings = getSettings(db);
            const revoked = streamSlots.enforce(settings);
            for (const item of revoked) {
                const target = io.sockets.sockets.get(item.socketId);
                if (target) target.emit('stream:revoked', { ...item, code: item.reason });
            }
        }
        const pub = getPublicSettings(db);
        io.emit('settings:updated', pub);
        io.emit('chat:status', { enabled: pub.chatEnabled, slowModeSec: pub.chatSlowModeSec });
        io.to('admins').emit('admin:refresh');
    });
    bus.on('chat:message', (message) => {
        io.emit('chat:message', message);
    });
    bus.on('chat:deleted', (payload) => {
        io.emit('chat:deleted', payload);
    });
    bus.on('chat:cleared', () => {
        io.emit('chat:cleared');
        io.to('admins').emit('admin:refresh');
    });
    bus.on('restrictions:changed', (payload) => {
        if (payload && payload.ip) emitRestrictionForIp(payload.ip);
    });
    bus.on('admin:refresh', () => {
        io.to('admins').emit('admin:refresh');
    });

    return {
        io,
        emitUsers,
        close: () => new Promise((resolve) => io.close(() => resolve()))
    };
}

module.exports = { attachRealtime, clientIp: getSocketIp };
