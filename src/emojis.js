const catalog = require('../public/js/emoji-data.js');

const KNOWN_EMOJIS = new Set(Array.isArray(catalog.emojis) ? catalog.emojis : []);

function normalizeEmoji(value) {
    if (value === undefined || value === null) return null;
    const emoji = String(value).trim();
    return emoji || null;
}

function isKnownEmoji(value) {
    const emoji = normalizeEmoji(value);
    return Boolean(emoji) && KNOWN_EMOJIS.has(emoji);
}

module.exports = { KNOWN_EMOJIS, normalizeEmoji, isKnownEmoji };
