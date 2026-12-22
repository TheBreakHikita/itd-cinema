const { HttpError } = require('./errors');

function mapRestriction(row) {
    if (!row) return null;
    return {
        ip: row.ip,
        reason: row.reason,
        expiresAt: row.expires_at === null || row.expires_at === undefined ? null : row.expires_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

function resolveExpiresAt(durationMinutes, now) {
    if (durationMinutes === null || durationMinutes === undefined) return null;
    const minutes = Number(durationMinutes);
    if (!Number.isInteger(minutes) || minutes <= 0) {
        throw new HttpError(400, 'BAD_DURATION', 'Некорректный срок ограничения');
    }
    return now + minutes * 60 * 1000;
}

function createRestrictions({ db }) {
    const activeWhere = '(expires_at IS NULL OR expires_at > ?)';

    function purgeExpired(now = Date.now()) {
        const mutes = db.prepare('DELETE FROM ip_mutes WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
        const bans = db.prepare('DELETE FROM ip_bans WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
        return mutes.changes + bans.changes;
    }

    function getMuteRow(ip, now = Date.now()) {
        return db.prepare(`SELECT * FROM ip_mutes WHERE ip = ? AND ${activeWhere}`).get(ip, now) || null;
    }

    function getBanRow(ip, now = Date.now()) {
        return db.prepare(`SELECT * FROM ip_bans WHERE ip = ? AND ${activeWhere}`).get(ip, now) || null;
    }

    function getActiveMute(ip, now = Date.now()) {
        return mapRestriction(getMuteRow(ip, now));
    }

    function getActiveBan(ip, now = Date.now()) {
        return mapRestriction(getBanRow(ip, now));
    }

    function getActiveForIp(ip, now = Date.now()) {
        return {
            muted: getActiveMute(ip, now),
            banned: getActiveBan(ip, now),
            serverTimeMs: now
        };
    }

    function listActive(now = Date.now()) {
        purgeExpired(now);
        const mutes = db.prepare('SELECT * FROM ip_mutes ORDER BY updated_at DESC, ip ASC').all().map(mapRestriction);
        const bans = db.prepare('SELECT * FROM ip_bans ORDER BY updated_at DESC, ip ASC').all().map(mapRestriction);
        return { mutes, bans };
    }

    function setMute(ip, { reason, durationMinutes }, now = Date.now()) {
        if (getBanRow(ip, now)) {
            throw new HttpError(409, 'IP_BANNED', 'Этот IP уже забанен. Сначала снимите бан.');
        }
        const expiresAt = resolveExpiresAt(durationMinutes, now);
        db.prepare(
            `INSERT INTO ip_mutes (ip, reason, expires_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(ip) DO UPDATE SET
                reason = excluded.reason,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at`
        ).run(ip, reason, expiresAt, now, now);
        return getActiveMute(ip, now);
    }

    function clearMute(ip) {
        return db.prepare('DELETE FROM ip_mutes WHERE ip = ?').run(ip).changes > 0;
    }

    function setBan(ip, { reason, durationMinutes }, now = Date.now()) {
        const expiresAt = resolveExpiresAt(durationMinutes, now);
        const tx = db.transaction(() => {
            db.prepare(
                `INSERT INTO ip_bans (ip, reason, expires_at, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(ip) DO UPDATE SET
                    reason = excluded.reason,
                    expires_at = excluded.expires_at,
                    updated_at = excluded.updated_at`
            ).run(ip, reason, expiresAt, now, now);
            db.prepare('DELETE FROM ip_mutes WHERE ip = ?').run(ip);
        });
        tx();
        return getActiveBan(ip, now);
    }

    function clearBan(ip) {
        return db.prepare('DELETE FROM ip_bans WHERE ip = ?').run(ip).changes > 0;
    }

    return {
        purgeExpired,
        getActiveMute,
        getActiveBan,
        getActiveForIp,
        listActive,
        setMute,
        clearMute,
        setBan,
        clearBan
    };
}

module.exports = { createRestrictions, mapRestriction, resolveExpiresAt };
