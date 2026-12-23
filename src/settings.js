const DEFAULTS = {
    site_title: 'ИТД Cinema',
    hall_name: 'Большой зал',
    timezone: 'Europe/Moscow',
    auto_start_grace_min: '10',
    chat_enabled: 'false',
    chat_slow_mode_sec: '0',
    banned_words: '[]',
    external_encoding_enabled: 'false',
    intro_media_id: '',
    viewer_limit: '0',
    ip_viewer_limit: '2'
};

const KEY_MAP = {
    siteTitle: 'site_title',
    hallName: 'hall_name',
    timezone: 'timezone',
    autoStartGraceMin: 'auto_start_grace_min',
    chatEnabled: 'chat_enabled',
    chatSlowModeSec: 'chat_slow_mode_sec',
    bannedWords: 'banned_words',
    externalEncodingEnabled: 'external_encoding_enabled',
    introMediaId: 'intro_media_id',
    viewerLimit: 'viewer_limit',
    ipViewerLimit: 'ip_viewer_limit'
};

function getRawSettings(db) {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    const raw = { ...DEFAULTS };
    for (const row of rows) {
        if (Object.prototype.hasOwnProperty.call(DEFAULTS, row.key)) raw[row.key] = row.value;
    }
    return raw;
}

function parseWords(value) {
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.filter((w) => typeof w === 'string') : [];
    } catch {
        return [];
    }
}

function getSettings(db) {
    const raw = getRawSettings(db);
    const grace = Number(raw.auto_start_grace_min);
    const slow = Number(raw.chat_slow_mode_sec);
    const introMediaId = Number(raw.intro_media_id);
    const viewerLimit = Number(raw.viewer_limit);
    const ipViewerLimit = Number(raw.ip_viewer_limit);
    return {
        siteTitle: raw.site_title,
        hallName: raw.hall_name,
        timezone: raw.timezone,
        autoStartGraceMin: Number.isFinite(grace) ? Math.max(0, Math.min(240, grace)) : 10,
        chatEnabled: raw.chat_enabled === 'true',
        chatSlowModeSec: Number.isFinite(slow) ? Math.max(0, Math.min(300, slow)) : 0,
        bannedWords: parseWords(raw.banned_words),
        externalEncodingEnabled: raw.external_encoding_enabled === 'true',
        introMediaId: Number.isInteger(introMediaId) && introMediaId > 0 ? introMediaId : null,
        viewerLimit: Number.isFinite(viewerLimit) ? Math.max(0, Math.min(100000, Math.trunc(viewerLimit))) : 0,
        ipViewerLimit: Number.isFinite(ipViewerLimit) ? Math.max(0, Math.min(1000, Math.trunc(ipViewerLimit))) : 2
    };
}

function getPublicSettings(db) {
    const s = getSettings(db);
    return {
        siteTitle: s.siteTitle,
        hallName: s.hallName,
        timezone: s.timezone,
        chatEnabled: s.chatEnabled,
        chatSlowModeSec: s.chatSlowModeSec,
        autoStartGraceMin: s.autoStartGraceMin
    };
}

function serializeSetting(key, value) {
    if (key === 'banned_words') return JSON.stringify(value);
    if (key === 'chat_enabled' || key === 'external_encoding_enabled') return value ? 'true' : 'false';
    if (key === 'intro_media_id') return value ? String(value) : '';
    if (key === 'auto_start_grace_min' || key === 'chat_slow_mode_sec' || key === 'viewer_limit' || key === 'ip_viewer_limit') {
        return String(value);
    }
    return String(value);
}

function updateSettings(db, patch) {
    const upsert = db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    const tx = db.transaction((changes) => {
        for (const [key, value] of Object.entries(changes)) {
            if (value === undefined) continue;
            const dbKey = KEY_MAP[key];
            if (!dbKey) continue;
            upsert.run(dbKey, serializeSetting(dbKey, value));
        }
    });
    tx(patch);
    return getSettings(db);
}

module.exports = { DEFAULTS, getSettings, getPublicSettings, updateSettings, getRawSettings };
