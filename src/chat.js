const segmenter =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('ru', { granularity: 'grapheme' })
        : null;

function escapeRegExp(word) {
    return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeForMatch(text) {
    return String(text || '')
        .toLocaleLowerCase('ru-RU')
        .replace(/\s+/g, ' ')
        .trim();
}

function maskBannedWords(text, words) {
    let result = text;
    for (const word of words) {
        const trimmed = String(word || '').trim();
        if (!trimmed) continue;
        try {
            const re = new RegExp(escapeRegExp(trimmed), 'giu');
            result = result.replace(re, '***');
        } catch {
            // ignore malformed patterns
        }
    }
    return result;
}

function findBannedWord(text, words) {
    const normalized = normalizeForMatch(text);
    for (const word of words || []) {
        const trimmed = normalizeForMatch(word);
        if (!trimmed) continue;
        if (normalized.includes(trimmed)) return String(word).trim();
    }
    return null;
}

const LINK_RE =
    /(?:https?:\/\/|hxxps?:\/\/|ftp:\/\/|www\.|t\.me\/|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|ru|net|org|info|biz|io|me|tv|cc|ly|link|site|online|xyz|app|dev|club|top|pro|su|ua|by|kz|uz|рф|бел|укр)(?:[/?#][^\s]*)?)/iu;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;

function containsLink(text) {
    const value = String(text || '');
    return LINK_RE.test(value) || IPV4_RE.test(value);
}

function graphemes(value) {
    const text = String(value || '');
    if (segmenter) return Array.from(segmenter.segment(text), (part) => part.segment);
    return Array.from(text);
}

function isEmojiGrapheme(value) {
    try {
        // Локальная проверка без циклической зависимости от src/emojis.js.
        const re =
            /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji_Modifier}|\p{Emoji_Component}|[\u200D\uFE0F\uFE0E\u20E3]|[\u{1F1E6}-\u{1F1FF}]|[\u{E0020}-\u{E007F}])+$/u;
        const hasPicture = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(value);
        const keycap = /[0-9#*]\uFE0F?\u20E3/u.test(value);
        return re.test(value) && (hasPicture || keycap);
    } catch {
        return false;
    }
}

function containsDangerousChars(text) {
    const value = String(text || '');
    if (!value) return false;
    if (/\r/.test(value)) return true;
    let nonEmojiCombining = 0;
    let newlineCount = 0;
    for (const char of value) {
        if (char === '\n') newlineCount += 1;
        if (char === '\t' || char === '\n') continue;
        const code = char.codePointAt(0);
        if (
            (code >= 0x00 && code <= 0x1f) ||
            (code >= 0x7f && code <= 0x9f) ||
            (code >= 0x202a && code <= 0x202e) ||
            (code >= 0x2066 && code <= 0x2069) ||
            code === 0x200e ||
            code === 0x200f ||
            code === 0x061c ||
            code === 0x2028 ||
            code === 0x2029
        ) {
            return true;
        }
    }
    if (newlineCount > 10) return true;
    for (const part of graphemes(value)) {
        if (isEmojiGrapheme(part)) continue;
        const combining = part.match(/[\p{Mn}\p{Mc}\p{Me}]/gu);
        if (combining && combining.length) {
            nonEmojiCombining += combining.length;
            if (nonEmojiCombining > 0) return true;
        }
        if (/[\u200b-\u200d\u2060\ufeff]/u.test(part)) return true;
    }
    return false;
}

function repeatedCharRun(text, minRun = 12) {
    let previous = '';
    let run = 0;
    for (const char of String(text || '')) {
        if (/\s/u.test(char)) {
            previous = '';
            run = 0;
            continue;
        }
        if (char === previous) run += 1;
        else {
            previous = char;
            run = 1;
        }
        if (run >= minRun) return true;
    }
    return false;
}

function antiSpamViolation(text, { previousText = '', previousAt = 0, now = Date.now() } = {}) {
    const value = String(text || '').trim();
    if (value.length > 300) return 'Слишком длинное сообщение';
    if (repeatedCharRun(value, 12)) return 'Слишком много одинаковых символов подряд';
    const newlines = value.match(/\n/g);
    if (newlines && newlines.length >= 8) return 'Слишком много переносов строк';
    const letters = value.match(/\p{L}/gu) || [];
    if (letters.length >= 12) {
        const upper = letters.filter((letter) => {
            const lower = letter.toLocaleLowerCase('ru-RU');
            return letter !== lower && letter === letter.toLocaleUpperCase('ru-RU');
        }).length;
        if (upper / letters.length > 0.7) return 'Слишком много заглавных букв';
    }
    if (
        previousText &&
        now - Number(previousAt || 0) < 30 * 1000 &&
        normalizeForMatch(previousText) === normalizeForMatch(value)
    ) {
        return 'Не отправляйте одно и то же сообщение повторно';
    }
    return null;
}

function checkChatFilters(text, settings, context = {}) {
    if (settings.chatBlockLinks && containsLink(text)) {
        return { code: 'CHAT_LINK_BLOCKED', error: 'Ссылки в чате запрещены' };
    }
    if (settings.chatBlockZalgo && containsDangerousChars(text)) {
        return { code: 'CHAT_BAD_SYMBOLS', error: 'Сообщение содержит недопустимые символы' };
    }
    if (settings.chatBlockBannedWords && findBannedWord(text, settings.bannedWords)) {
        return { code: 'CHAT_BANNED_WORD', error: 'Сообщение содержит запрещённое слово' };
    }
    if (settings.chatAntiSpam) {
        const spam = antiSpamViolation(text, context);
        if (spam) return { code: 'CHAT_ANTISPAM', error: spam };
    }
    return null;
}

function serializeMessage(row, { includeIp = false } = {}) {
    const message = {
        id: row.id,
        nickname: row.nickname,
        emoji: row.author_emoji || null,
        text: row.text,
        createdAt: row.created_at
    };
    if (includeIp) message.ip = row.author_ip || null;
    return message;
}

const CHAT_PAGE_DEFAULT = 50;
const CHAT_PAGE_MAX = 100;

function listChatMessages(db, limit = 100, { includeIp = false } = {}) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    return db
        .prepare(
            'SELECT id, nickname, author_emoji, author_ip, text, created_at FROM chat_messages WHERE deleted_at IS NULL ORDER BY id DESC LIMIT ?'
        )
        .all(safeLimit)
        .reverse()
        .map((row) => serializeMessage(row, { includeIp }));
}

function listChatMessagesPage(db, { limit = CHAT_PAGE_DEFAULT, beforeId = null } = {}) {
    const safeLimit = Math.max(1, Math.min(CHAT_PAGE_MAX, Math.trunc(Number(limit)) || CHAT_PAGE_DEFAULT));
    const hasBefore = beforeId !== null && beforeId !== undefined;
    const rows = hasBefore
        ? db
              .prepare(
                  'SELECT id, nickname, author_emoji, text, created_at FROM chat_messages WHERE deleted_at IS NULL AND id < ? ORDER BY id DESC LIMIT ?'
              )
              .all(beforeId, safeLimit + 1)
        : db
              .prepare(
                  'SELECT id, nickname, author_emoji, text, created_at FROM chat_messages WHERE deleted_at IS NULL ORDER BY id DESC LIMIT ?'
              )
              .all(safeLimit + 1);
    const hasMore = rows.length > safeLimit;
    if (hasMore) rows.pop();
    return {
        messages: rows.reverse().map(serializeMessage),
        hasMore
    };
}

function addChatMessage(db, { nickname, emoji = null, ip = null, text, createdAt = Date.now() }) {
    const authorEmoji = emoji || null;
    const authorIp = ip || null;
    const info = db
        .prepare(
            'INSERT INTO chat_messages (nickname, author_emoji, author_ip, text, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(nickname, authorEmoji, authorIp, text, createdAt);
    return { id: Number(info.lastInsertRowid), nickname, emoji: authorEmoji, text, createdAt };
}

function deleteChatMessage(db, id, now = Date.now()) {
    const info = db
        .prepare('UPDATE chat_messages SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
        .run(now, id);
    return info.changes > 0;
}

function clearChatMessages(db, now = Date.now()) {
    const info = db.prepare('UPDATE chat_messages SET deleted_at = ? WHERE deleted_at IS NULL').run(now);
    return info.changes;
}

function trimChatHistory(db, keep = 1000) {
    db.prepare(
        'DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY id DESC LIMIT ?)'
    ).run(keep);
}

module.exports = {
    maskBannedWords,
    findBannedWord,
    containsLink,
    containsDangerousChars,
    antiSpamViolation,
    checkChatFilters,
    listChatMessages,
    listChatMessagesPage,
    addChatMessage,
    deleteChatMessage,
    clearChatMessages,
    trimChatHistory,
    CHAT_PAGE_DEFAULT,
    CHAT_PAGE_MAX
};
