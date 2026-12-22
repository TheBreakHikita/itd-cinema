const crypto = require('crypto');

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function scryptAsync(password, salt, keylen, options) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
            if (err) reject(err);
            else resolve(derivedKey);
        });
    });
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derived = await scryptAsync(String(password), salt, KEY_LEN, {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
        maxmem: 128 * 1024 * 1024
    });
    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

async function verifyPassword(password, stored) {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    if (N <= 0 || N > 1 << 20 || r <= 0 || p <= 0) return false;
    let salt;
    let expected;
    try {
        salt = Buffer.from(parts[4], 'hex');
        expected = Buffer.from(parts[5], 'hex');
    } catch {
        return false;
    }
    if (!salt.length || !expected.length) return false;
    try {
        const derived = await scryptAsync(String(password), salt, expected.length, {
            N,
            r,
            p,
            maxmem: 128 * 1024 * 1024
        });
        return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    } catch {
        return false;
    }
}

function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header) {
    const result = {};
    if (typeof header !== 'string' || !header) return result;
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index === -1) continue;
        const key = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        if (!key) continue;
        try {
            result[key] = decodeURIComponent(value);
        } catch {
            result[key] = value;
        }
    }
    return result;
}

function createAuth({ db, config }) {
    const sessionMs = config.sessionDays * 24 * 60 * 60 * 1000;

    function createSession(adminId, now = Date.now()) {
        const token = crypto.randomBytes(32).toString('base64url');
        const expiresAt = now + sessionMs;
        db.prepare(
            'INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
        ).run(hashToken(token), adminId, expiresAt, now);
        return { token, expiresAt };
    }

    function getAdminByToken(token, now = Date.now()) {
        if (!token) return null;
        const row = db
            .prepare(
                `SELECT a.id, a.username, a.password_hash, s.expires_at
                 FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
                 WHERE s.token_hash = ? AND s.expires_at > ?`
            )
            .get(hashToken(token), now);
        return row || null;
    }

    function getAdminFromToken(token, now = Date.now()) {
        const admin = getAdminByToken(token, now);
        return admin ? { id: admin.id, username: admin.username } : null;
    }

    function getAdminFromCookieHeader(cookieHeader, now = Date.now()) {
        const cookies = parseCookies(cookieHeader);
        return getAdminFromToken(cookies[config.cookieName], now);
    }

    function getTokenFromRequest(req) {
        const header = req.headers && req.headers.authorization;
        if (typeof header === 'string') {
            const match = /^Bearer\s+(.+)$/i.exec(header.trim());
            if (match && match[1]) return match[1].trim();
        }
        if (req.cookies && req.cookies[config.cookieName]) return req.cookies[config.cookieName];
        if (req.headers && req.headers.cookie) {
            return parseCookies(req.headers.cookie)[config.cookieName] || null;
        }
        return null;
    }

    function getAdminFromRequest(req) {
        return getAdminFromToken(getTokenFromRequest(req));
    }

    function destroySessionByToken(token) {
        if (!token) return;
        db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(hashToken(token));
    }

    function destroyOtherSessions(adminId, keepToken) {
        const keepHash = hashToken(keepToken || '');
        db.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND token_hash != ?').run(adminId, keepHash);
    }

    function purgeExpiredSessions(now = Date.now()) {
        db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(now);
    }

    function isAllowedOrigin(origin) {
        if (!origin) return false;
        if (origin === config.publicOrigin) return true;
        return Array.isArray(config.allowedOrigins) && config.allowedOrigins.includes(origin);
    }

    function setSessionCookie(res, token) {
        res.cookie(config.cookieName, token, {
            httpOnly: true,
            secure: config.secureCookies,
            sameSite: config.cookieSameSite || 'lax',
            path: '/',
            maxAge: sessionMs
        });
    }

    function clearSessionCookie(res) {
        res.clearCookie(config.cookieName, {
            httpOnly: true,
            secure: config.secureCookies,
            sameSite: config.cookieSameSite || 'lax',
            path: '/'
        });
    }

    function requireAdmin(req, res, next) {
        const admin = getAdminFromRequest(req);
        if (!admin) {
            return res.status(401).json({
                error: { code: 'UNAUTHORIZED', message: 'Требуется вход администратора' }
            });
        }
        req.admin = admin;
        next();
    }

    function originMatchesRequestHost(origin, req) {
        try {
            const parsed = new URL(origin);
            const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
            const host = forwardedHost || String(req.headers.host || '');
            if (!host || parsed.host !== host) return false;
            const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
            if (forwardedProto && parsed.protocol !== `${forwardedProto}:`) return false;
            return true;
        } catch {
            return false;
        }
    }

    function requireSameOrigin(req, res, next) {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        const origin = req.headers.origin;
        if (!origin) return next();
        if (!isAllowedOrigin(origin) && !originMatchesRequestHost(origin, req)) {
            return res.status(403).json({
                error: { code: 'BAD_ORIGIN', message: 'Запрос с недопустимого источника' }
            });
        }
        next();
    }

    async function bootstrapAdmin(envPassword, logger = console) {
        const count = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;
        if (count > 0) return { created: false };
        let password = envPassword;
        let generated = false;
        if (!password) {
            password = crypto.randomBytes(15).toString('base64url');
            generated = true;
        }
        const passwordHash = await hashPassword(password);
        db.prepare('INSERT INTO admins (username, password_hash, updated_at) VALUES (?, ?, ?)').run(
            config.adminUsername,
            passwordHash,
            Date.now()
        );
        if (generated) {
            logger.warn(`Создан администратор "${config.adminUsername}". Сгенерированный пароль: ${password}`);
        } else {
            logger.log(`Создан администратор "${config.adminUsername}" из ADMIN_PASSWORD.`);
        }
        return { created: true, username: config.adminUsername };
    }

    return {
        createSession,
        getAdminByToken,
        getAdminFromToken,
        getAdminFromCookieHeader,
        getTokenFromRequest,
        getAdminFromRequest,
        destroySessionByToken,
        destroyOtherSessions,
        purgeExpiredSessions,
        isAllowedOrigin,
        setSessionCookie,
        clearSessionCookie,
        requireAdmin,
        requireSameOrigin,
        bootstrapAdmin
    };
}

module.exports = {
    hashPassword,
    verifyPassword,
    hashToken,
    parseCookies,
    createAuth
};
