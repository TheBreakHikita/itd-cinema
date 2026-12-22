const express = require('express');
const { getPublicSettings } = require('../settings');
const { listChatMessages } = require('../chat');
const { getRequestIp } = require('../ip');

function createPublicRouter({ db, playback, screenings, auth, restrictions }) {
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
        res.json({
            serverTimeMs: now,
            settings,
            playback: playback.getSnapshot(now),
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
                messages: listChatMessages(db, 100)
            }
        });
    });

    router.get('/public/schedule', (req, res) => {
        const now = Date.now();
        const settings = getPublicSettings(db);
        res.json({
            serverTimeMs: now,
            timezone: settings.timezone,
            items: screenings.listPublic(now)
        });
    });

    return router;
}

module.exports = { createPublicRouter };
