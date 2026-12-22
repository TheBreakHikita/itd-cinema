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
        text: row.text,
        createdAt: row.created_at
    };
}

function listChatMessages(db, limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    return db
        .prepare(
            'SELECT id, nickname, text, created_at FROM chat_messages WHERE deleted_at IS NULL ORDER BY id DESC LIMIT ?'
        )
        .all(safeLimit)
        .reverse()
        .map(serializeMessage);
}

function addChatMessage(db, { nickname, text, createdAt = Date.now() }) {
    const info = db
        .prepare('INSERT INTO chat_messages (nickname, text, created_at) VALUES (?, ?, ?)')
        .run(nickname, text, createdAt);
    return { id: Number(info.lastInsertRowid), nickname, text, createdAt };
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
    addChatMessage,
    deleteChatMessage,
    clearChatMessages,
    trimChatHistory
};
