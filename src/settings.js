const DEFAULTS = {
    site_title: 'ИТД Cinema',
    hall_name: 'Большой зал',
    timezone: 'Europe/Moscow',
    auto_start_grace_min: '10',
    chat_enabled: 'false',
    chat_slow_mode_sec: '0',
    banned_words: '[]',
    chat_block_links: 'true',
    chat_block_zalgo: 'true',
    chat_block_banned_words: 'false',
    chat_antispam: 'true',
    external_encoding_enabled: 'false',
    intro_media_id: '',
    intro_media_ids: '',
    shuffle_ads: 'false',
    shuffle_intros: 'false',
    ads_once_per_day: 'false',
    intros_once_per_day: 'false',
    viewer_limit: '0',
    ip_viewer_limit: '2',
    snow_enabled: 'true'
};

const KEY_MAP = {
    siteTitle: 'site_title',
    hallName: 'hall_name',
    timezone: 'timezone',
    autoStartGraceMin: 'auto_start_grace_min',
    chatEnabled: 'chat_enabled',
    chatSlowModeSec: 'chat_slow_mode_sec',
    bannedWords: 'banned_words',
    chatBlockLinks: 'chat_block_links',
    chatBlockZalgo: 'chat_block_zalgo',
    chatBlockBannedWords: 'chat_block_banned_words',
    chatAntiSpam: 'chat_antispam',
    externalEncodingEnabled: 'external_encoding_enabled',
    introMediaId: 'intro_media_id',
    introMediaIds: 'intro_media_ids',
    shuffleAds: 'shuffle_ads',
    shuffleIntros: 'shuffle_intros',
    adsOncePerDay: 'ads_once_per_day',
    introsOncePerDay: 'intros_once_per_day',
    viewerLimit: 'viewer_limit',
    ipViewerLimit: 'ip_viewer_limit',
    snowEnabled: 'snow_enabled'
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

function parseIdArray(value) {
    try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed)) return [];
        return Array.from(
            new Set(parsed.map(Number).filter((id) => Number.isInteger(id) && id > 0))
        );
    } catch {
        return [];
    }
}

function getSettings(db) {
    const raw = getRawSettings(db);
    const grace = Number(raw.auto_start_grace_min);
    const slow = Number(raw.chat_slow_mode_sec);
    const legacyIntroId = Number(raw.intro_media_id);
    const parsedIntroIds =
        raw.intro_media_ids !== '' ? parseIdArray(raw.intro_media_ids) : [];
    const introMediaIds =
        raw.intro_media_ids !== ''
            ? parsedIntroIds
            : Number.isInteger(legacyIntroId) && legacyIntroId > 0
              ? [legacyIntroId]
              : [];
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
        chatBlockLinks: raw.chat_block_links === 'true',
        chatBlockZalgo: raw.chat_block_zalgo === 'true',
        chatBlockBannedWords: raw.chat_block_banned_words === 'true',
        chatAntiSpam: raw.chat_antispam === 'true',
        externalEncodingEnabled: raw.external_encoding_enabled === 'true',
        introMediaId: introMediaIds[0] || null,
        introMediaIds,
        shuffleAds: raw.shuffle_ads === 'true',
        shuffleIntros: raw.shuffle_intros === 'true',
        adsOncePerDay: raw.ads_once_per_day === 'true',
        introsOncePerDay: raw.intros_once_per_day === 'true',
        viewerLimit: Number.isFinite(viewerLimit) ? Math.max(0, Math.min(100000, Math.trunc(viewerLimit))) : 0,
        ipViewerLimit: Number.isFinite(ipViewerLimit) ? Math.max(0, Math.min(1000, Math.trunc(ipViewerLimit))) : 2,
        snowEnabled: raw.snow_enabled === 'true'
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
        autoStartGraceMin: s.autoStartGraceMin,
        snowEnabled: s.snowEnabled
    };
}

function serializeSetting(key, value) {
    if (key === 'banned_words' || key === 'intro_media_ids') return JSON.stringify(value || []);
    if (
        key === 'chat_enabled' ||
        key === 'external_encoding_enabled' ||
        key === 'chat_block_links' ||
        key === 'chat_block_zalgo' ||
        key === 'chat_block_banned_words' ||
        key === 'chat_antispam' ||
        key === 'shuffle_ads' ||
        key === 'shuffle_intros' ||
        key === 'ads_once_per_day' ||
        key === 'intros_once_per_day' ||
        key === 'snow_enabled'
    ) {
        return value ? 'true' : 'false';
    }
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
    const normalized = { ...patch };
    if (normalized.introMediaIds !== undefined) {
        const ids = Array.isArray(normalized.introMediaIds)
            ? Array.from(new Set(normalized.introMediaIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)))
            : [];
        normalized.introMediaIds = ids;
        if (normalized.introMediaId === undefined) normalized.introMediaId = ids[0] || null;
    } else if (normalized.introMediaId !== undefined) {
        normalized.introMediaIds = normalized.introMediaId ? [Number(normalized.introMediaId)] : [];
    }
    const tx = db.transaction((changes) => {
        for (const [key, value] of Object.entries(changes)) {
            if (value === undefined) continue;
            const dbKey = KEY_MAP[key];
            if (!dbKey) continue;
            upsert.run(dbKey, serializeSetting(dbKey, value));
        }
    });
    tx(normalized);
    return getSettings(db);
}

module.exports = { DEFAULTS, getSettings, getPublicSettings, updateSettings, getRawSettings };
