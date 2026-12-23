function escapeRegExp(word) {
    return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function serializeMessage(row) {
    return {
        id: row.id,
        nickname: row.nickname,
        emoji: row.author_emoji || null,
        text: row.text,
        createdAt: row.created_at
    };
}

const CHAT_PAGE_DEFAULT = 50;
const CHAT_PAGE_MAX = 100;

function listChatMessages(db, limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    return db
        .prepare(
            'SELECT id, nickname, author_emoji, text, created_at FROM chat_messages WHERE deleted_at IS NULL ORDER BY id DESC LIMIT ?'
        )
        .all(safeLimit)
        .reverse()
        .map(serializeMessage);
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

function addChatMessage(db, { nickname, emoji = null, text, createdAt = Date.now() }) {
    const authorEmoji = emoji || null;
    const info = db
        .prepare('INSERT INTO chat_messages (nickname, author_emoji, text, created_at) VALUES (?, ?, ?, ?)')
        .run(nickname, authorEmoji, text, createdAt);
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
    listChatMessages,
    listChatMessagesPage,
    addChatMessage,
    deleteChatMessage,
    clearChatMessages,
    trimChatHistory,
    CHAT_PAGE_DEFAULT,
    CHAT_PAGE_MAX
};
