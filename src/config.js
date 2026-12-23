const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

function numberFromEnv(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function trimOrigin(value) {
    return String(value || '').trim().replace(/\/+$/, '');
}

function parseOrigins(value) {
    return String(value || '')
        .split(',')
        .map(trimOrigin)
        .filter(Boolean);
}

function parseTrustProxy(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const text = String(value).trim();
    const lower = text.toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(lower)) return true;
    if (['false', '0', 'no', 'off'].includes(lower)) return false;
    const n = Number(text);
    if (Number.isInteger(n) && n >= 0) return n;
    return text;
}

function loadConfig(env = process.env) {
    const dataDir = path.resolve(env.DATA_DIR || path.join(ROOT_DIR, 'data'));
    const publicOrigin = trimOrigin(env.PUBLIC_ORIGIN || 'http://localhost:3000');
    const selfOrigin = trimOrigin(env.SELF_ORIGIN || '');
    const allowedOrigins = Array.from(
        new Set([publicOrigin, selfOrigin, ...parseOrigins(env.CORS_ORIGINS)].filter(Boolean))
    );
    const requestedSameSite = String(env.COOKIE_SAMESITE || 'lax').trim().toLowerCase();
    const cookieSameSite = ['lax', 'strict', 'none'].includes(requestedSameSite) ? requestedSameSite : 'lax';
    const isProduction = env.NODE_ENV === 'production';

    return {
        nodeEnv: env.NODE_ENV || 'development',
        isProduction,
        port: numberFromEnv(env.PORT, 3000),
        host: env.HOST || '127.0.0.1',
        publicOrigin,
        selfOrigin,
        allowedOrigins,
        trustProxy: parseTrustProxy(env.TRUST_PROXY, 'loopback'),
        cookieSameSite,
        secureCookies:
            isProduction ||
            publicOrigin.startsWith('https://') ||
            selfOrigin.startsWith('https://') ||
            cookieSameSite === 'none',
        publicDir: path.join(ROOT_DIR, 'public'),
        dataDir,
        mediaDir: path.join(dataDir, 'media'),
        workDir: path.join(dataDir, 'work'),
        incomingDir: path.join(dataDir, 'work', 'incoming'),
        dbPath: env.DB_PATH || path.join(dataDir, 'cinema.sqlite'),
        sessionDays: 7,
        cookieName: 'itd_sid',
        maxUploadBytes: numberFromEnv(env.MAX_UPLOAD_BYTES, 8 * 1024 * 1024 * 1024),
        uploadChunkBytes: Math.max(1, numberFromEnv(env.UPLOAD_CHUNK_BYTES, 32 * 1024 * 1024)),
        maxHeight: Math.max(144, numberFromEnv(env.MAX_HEIGHT, 1080)),
        minFreeDiskMb: numberFromEnv(env.MIN_FREE_DISK_MB, 2048),
        ffmpegBin: env.FFMPEG_BIN || 'ffmpeg',
        ffprobeBin: env.FFPROBE_BIN || 'ffprobe',
        ytdlpBin: env.YTDLP_BIN || 'yt-dlp',
        ytdlpProxy: env.YTDLP_PROXY || '',
        ytdlpCookiesFile: env.YTDLP_COOKIES_FILE || '',
        ytdlpForceIpv6: ['1', 'true', 'yes', 'on'].includes(String(env.YTDLP_FORCE_IPV6 || '').toLowerCase()),
        ytdlpForceIpv4: ['1', 'true', 'yes', 'on'].includes(String(env.YTDLP_FORCE_IPV4 || '').toLowerCase()),
        adminUsername: env.ADMIN_USERNAME || 'admin',
        adminPassword: env.ADMIN_PASSWORD || '',
        schedulerIntervalMs: numberFromEnv(env.SCHEDULER_INTERVAL_MS, 5000),
        playbackTickMs: numberFromEnv(env.PLAYBACK_TICK_MS, 1000),
        workerPollMs: numberFromEnv(env.WORKER_POLL_MS, 2000),
        refreshPollMs: numberFromEnv(env.REFRESH_POLL_MS, 2000),
        ffmpegTimeoutMs: numberFromEnv(env.FFMPEG_TIMEOUT_MS, 6 * 60 * 60 * 1000),
        ytdlpTimeoutMs: numberFromEnv(env.YTDLP_TIMEOUT_MS, 6 * 60 * 60 * 1000),
        encoderLeaseMs: Math.max(10000, numberFromEnv(env.ENCODER_LEASE_MS, 60000)),
        encoderHeartbeatMs: Math.max(1000, numberFromEnv(env.ENCODER_HEARTBEAT_MS, 10000)),
        encoderLocalGraceMs: numberFromEnv(env.ENCODER_LOCAL_GRACE_MS, 5000),
        encoderMaxAttempts: Math.max(1, numberFromEnv(env.ENCODER_MAX_ATTEMPTS, 3)),
        encoderChunkBytes: Math.max(1024 * 1024, numberFromEnv(env.ENCODER_CHUNK_BYTES, 32 * 1024 * 1024)),
        encoderOnlineWindowMs: Math.max(5000, numberFromEnv(env.ENCODER_ONLINE_WINDOW_MS, 30000)),
        maxEncodedBytes: Math.max(1, numberFromEnv(env.MAX_ENCODED_BYTES, 2 * 1024 * 1024 * 1024)),
        loginWindowMs: 60 * 1000,
        loginMaxAttempts: 5
    };
}

module.exports = { loadConfig, ROOT_DIR };
