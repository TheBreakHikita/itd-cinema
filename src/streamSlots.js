function createStreamSlots() {
    const slots = new Map();

    function limits(settings) {
        return {
            viewerLimit: Math.max(0, Number(settings && settings.viewerLimit) || 0),
            ipViewerLimit: Math.max(0, Number(settings && settings.ipViewerLimit) || 0)
        };
    }

    function count() {
        let total = 0;
        for (const slot of slots.values()) {
            if (!slot.isAdmin) total += 1;
        }
        return total;
    }

    function countIp(ip) {
        let total = 0;
        const normalized = String(ip || '');
        for (const slot of slots.values()) {
            if (!slot.isAdmin && slot.ip === normalized) total += 1;
        }
        return total;
    }

    function statusFor(ip, isAdmin, settings) {
        const { viewerLimit, ipViewerLimit } = limits(settings);
        const viewers = count();
        const ipViewers = countIp(ip);
        const result = {
            allowed: true,
            reason: null,
            viewers,
            viewerLimit,
            ipViewers,
            ipViewerLimit
        };
        if (isAdmin) return result;
        if (viewerLimit > 0 && viewers >= viewerLimit) {
            result.allowed = false;
            result.reason = 'VIEWER_LIMIT';
            return result;
        }
        if (ipViewerLimit > 0 && ipViewers >= ipViewerLimit) {
            result.allowed = false;
            result.reason = 'IP_LIMIT';
        }
        return result;
    }

    function acquire({ socketId, ip = '', isAdmin = false, settings, now = Date.now() }) {
        const existing = slots.get(socketId);
        if (existing) {
            return { ok: true, slot: existing, ...statusFor(existing.ip, existing.isAdmin, settings) };
        }
        const status = statusFor(ip, isAdmin, settings);
        if (!status.allowed) {
            return { ok: false, code: status.reason, ...status };
        }
        const slot = {
            socketId,
            ip: String(ip || ''),
            isAdmin: Boolean(isAdmin),
            createdAt: now
        };
        slots.set(socketId, slot);
        return { ok: true, slot, ...statusFor(ip, isAdmin, settings) };
    }

    function release(socketId) {
        return slots.delete(socketId);
    }

    function get(socketId) {
        return slots.get(socketId) || null;
    }

    function enforce(settings, now = Date.now()) {
        const { viewerLimit, ipViewerLimit } = limits(settings);
        const ordered = Array.from(slots.values())
            .filter((slot) => !slot.isAdmin)
            .sort((a, b) => a.createdAt - b.createdAt || String(a.socketId).localeCompare(String(b.socketId)));
        const perIp = new Map();
        const kept = [];
        const revoked = [];
        for (const slot of ordered) {
            const ipCount = (perIp.get(slot.ip) || 0) + 1;
            perIp.set(slot.ip, ipCount);
            if (viewerLimit > 0 && kept.length >= viewerLimit) {
                revoked.push({ socketId: slot.socketId, reason: 'VIEWER_LIMIT', ip: slot.ip });
                continue;
            }
            if (ipViewerLimit > 0 && ipCount > ipViewerLimit) {
                revoked.push({ socketId: slot.socketId, reason: 'IP_LIMIT', ip: slot.ip });
                continue;
            }
            kept.push(slot);
        }
        for (const item of revoked) slots.delete(item.socketId);
        return revoked.map((item) => ({
            ...statusFor(item.ip, false, settings),
            socketId: item.socketId,
            reason: item.reason,
            serverTimeMs: now
        }));
    }

    return { acquire, release, get, count, countIp, statusFor, enforce };
}

module.exports = { createStreamSlots };
