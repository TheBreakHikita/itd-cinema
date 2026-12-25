const catalog = require('../public/js/emoji-data.js');

const KNOWN_EMOJIS = new Set(Array.isArray(catalog.emojis) ? catalog.emojis : []);
const MAX_EMOJI_LENGTH = 64;
const MAX_EMOJI_GRAPHEMES = 8;
const EMOJI_CHARS_RE =
    /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji_Modifier}|\p{Emoji_Component}|[\u200D\uFE0F\uFE0E\u20E3]|[\u{1F1E6}-\u{1F1FF}]|[\u{E0020}-\u{E007F}])+$/u;
const EMOJI_HAS_PICTURE_RE = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const KEYCAP_RE = /[0-9#*]\uFE0F?\u20E3/u;
const segmenter =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('ru', { granularity: 'grapheme' })
        : null;

function normalizeEmoji(value) {
    if (value === undefined || value === null) return null;
    const emoji = String(value).trim();
    return emoji || null;
}

function graphemeCount(value) {
    if (segmenter) return Array.from(segmenter.segment(value)).length;
    return Array.from(value).length;
}

function isValidEmoji(value) {
    const emoji = normalizeEmoji(value);
    if (!emoji) return false;
    if (emoji.length > MAX_EMOJI_LENGTH) return false;
    if (!EMOJI_CHARS_RE.test(emoji)) return false;
    if (!EMOJI_HAS_PICTURE_RE.test(emoji) && !KEYCAP_RE.test(emoji)) return false;
    return graphemeCount(emoji) <= MAX_EMOJI_GRAPHEMES;
}

function isKnownEmoji(value) {
    const emoji = normalizeEmoji(value);
    return Boolean(emoji) && KNOWN_EMOJIS.has(emoji);
}

module.exports = {
    KNOWN_EMOJIS,
    MAX_EMOJI_LENGTH,
    normalizeEmoji,
    isValidEmoji,
    isKnownEmoji
};
