const express = require('express');
const { getPublicSettings, getSettings } = require('../settings');
const { listChatMessagesPage, CHAT_PAGE_DEFAULT, CHAT_PAGE_MAX } = require('../chat');
const { getRequestIp } = require('../ip');

function createPublicRouter({ db, playback, screenings, auth, restrictions, afisha, streamSlots = null }) {
    const router = express.Router();

    router.use((req, res, next) => {
        if (auth && auth.getAdminFromRequest(req)) {
            req.restrictionIp = '';
            return next();
        }
        const now = Date.now();
        const ip = getRequestIp(req);
        const ban = restrictions.getActiveBan(ip, now);
        if (ban) {
            return res.status(403).json({
                error: {
                    code: 'IP_BANNED',
                    message: 'Доступ к кинотеатру ограничен администратором',
                    details: {
                        reason: ban.reason,
                        expiresAt: ban.expiresAt,
                        serverTimeMs: now
                    }
                }
            });
        }
        req.restrictionIp = ip;
        return next();
    });

    router.get('/public/state', (req, res) => {
        const now = Date.now();
        const settings = getPublicSettings(db);
        const mute = req.restrictionIp ? restrictions.getActiveMute(req.restrictionIp, now) : null;
        const chatPage = listChatMessagesPage(db, { limit: CHAT_PAGE_DEFAULT });
        res.json({
            serverTimeMs: now,
            settings,
            playback: playback.getSnapshot(now),
            nextScreening: screenings.getNextScreening ? screenings.getNextScreening(now) : null,
            restriction: {
                muted: mute
                    ? {
                          reason: mute.reason,
                          expiresAt: mute.expiresAt,
                          createdAt: mute.createdAt
                      }
                    : null
            },
            chat: {
                enabled: settings.chatEnabled,
                slowModeSec: settings.chatSlowModeSec,
                messages: chatPage.messages,
                hasMore: chatPage.hasMore,
                pageSize: CHAT_PAGE_DEFAULT
            }
        });
    });

    router.get('/public/chat/messages', (req, res) => {
        let limit = CHAT_PAGE_DEFAULT;
        if (req.query.limit !== undefined) {
            const rawLimit = String(req.query.limit);
            if (!/^\d+$/.test(rawLimit)) {
                return res.status(400).json({
                    error: { code: 'BAD_REQUEST', message: 'Параметр limit должен быть целым числом' }
                });
            }
            limit = Number(rawLimit);
            if (limit < 1 || limit > CHAT_PAGE_MAX) {
                return res.status(400).json({
                    error: {
                        code: 'BAD_REQUEST',
                        message: `Параметр limit должен быть от 1 до ${CHAT_PAGE_MAX}`
                    }
                });
            }
        }

        let beforeId = null;
        if (req.query.before !== undefined) {
            const rawBefore = String(req.query.before);
            if (!/^\d+$/.test(rawBefore) || Number(rawBefore) < 1) {
                return res.status(400).json({
                    error: { code: 'BAD_REQUEST', message: 'Параметр before должен быть положительным целым числом' }
                });
            }
            beforeId = Number(rawBefore);
        }

        const page = listChatMessagesPage(db, { limit, beforeId });
        res.set('Cache-Control', 'no-store');
        return res.json(page);
    });

    router.get('/public/stream/status', (req, res) => {
        const now = Date.now();
        const settings = getSettings(db);
        const isAdmin = Boolean(auth && auth.getAdminFromRequest(req));
        const ip = getRequestIp(req);
        const status = streamSlots
            ? streamSlots.statusFor(ip, isAdmin, settings)
            : {
                  allowed: true,
                  reason: null,
                  viewers: 0,
                  viewerLimit: Math.max(0, Number(settings.viewerLimit) || 0),
                  ipViewers: 0,
                  ipViewerLimit: Math.max(0, Number(settings.ipViewerLimit) || 0)
              };
        res.set('Cache-Control', 'no-store');
        res.json({ serverTimeMs: now, ...status });
    });

    router.get('/public/schedule', (req, res) => {
        const now = Date.now();
        const settings = getPublicSettings(db);
        const snapshot = playback.getSnapshot(now);
        res.json({
            serverTimeMs: now,
            timezone: settings.timezone,
            playbackActive: Boolean(snapshot && snapshot.active),
            items: screenings.listPublic(now),
            announcements: screenings.listPublicAnnouncements ? screenings.listPublicAnnouncements(now) : [],
            queue: screenings.listPublicQueue ? screenings.listPublicQueue(now) : [],
            posters: afisha ? afisha.listPosters() : [],
            nextScreening: screenings.getNextScreening ? screenings.getNextScreening(now) : null
        });
    });

    router.get('/public/next-screening', (req, res) => {
        const now = Date.now();
        res.set('Cache-Control', 'no-store');
        res.json({
            serverTimeMs: now,
            nextScreening: screenings.getNextScreening ? screenings.getNextScreening(now) : null
        });
    });

    return router;
}

module.exports = { createPublicRouter };
