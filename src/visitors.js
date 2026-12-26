function recordVisitor(db, { ip, nickname, emoji = null, userAgent = '', now = Date.now() } = {}) {
    const cleanIp = String(ip || '').trim();
    const cleanNickname = String(nickname || '').trim();
    if (!cleanIp || !cleanNickname) return null;
    const cleanEmoji = String(emoji || '').trim();
    db.prepare(
        `INSERT INTO visitors (ip, nickname, emoji, first_seen_at, last_seen_at, last_user_agent)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(ip, nickname, emoji) DO UPDATE SET
            last_seen_at = excluded.last_seen_at,
            last_user_agent = CASE
                WHEN excluded.last_user_agent <> '' THEN excluded.last_user_agent
                ELSE visitors.last_user_agent
            END`
    ).run(cleanIp, cleanNickname, cleanEmoji, now, now, String(userAgent || '').slice(0, 500));
    return db
        .prepare('SELECT * FROM visitors WHERE ip = ? AND nickname = ? AND emoji = ?')
        .get(cleanIp, cleanNickname, cleanEmoji);
}

function mapVisitor(row, onlineIps) {
    return {
        id: row.id,
        ip: row.ip,
        nickname: row.nickname,
        emoji: row.emoji || '',
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
        online: Boolean(onlineIps && onlineIps.has(row.ip))
    };
}

function listVisitors(db, { search = '', limit = 100, offset = 0, onlineIps = new Set() } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit)) || 100));
    const safeOffset = Math.max(0, Math.trunc(Number(offset)) || 0);
    const query = String(search || '').trim();
    const where = query
        ? 'WHERE ip LIKE ? OR nickname LIKE ? OR emoji LIKE ?'
        : '';
    const params = query ? [`%${query}%`, `%${query}%`, `%${query}%`] : [];
    const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM visitors ${where}`).get(...params);
    const rows = db
        .prepare(
            `SELECT * FROM visitors ${where}
             ORDER BY last_seen_at DESC, id DESC
             LIMIT ? OFFSET ?`
        )
        .all(...params, safeLimit, safeOffset);
    return {
        total: Number(totalRow && totalRow.count) || 0,
        limit: safeLimit,
        offset: safeOffset,
        items: rows.map((row) => mapVisitor(row, onlineIps))
    };
}

function deleteVisitor(db, id) {
    const info = db.prepare('DELETE FROM visitors WHERE id = ?').run(Number(id));
    return Number(info.changes) > 0;
}

function clearVisitors(db) {
    const info = db.prepare('DELETE FROM visitors').run();
    return Number(info.changes) || 0;
}

module.exports = { recordVisitor, listVisitors, deleteVisitor, clearVisitors };
