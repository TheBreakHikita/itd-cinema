const { HttpError } = require('./errors');

function normalizeText(value, max) {
    return String(value === undefined || value === null ? '' : value)
        .trim()
        .slice(0, max);
}

function normalizeNullable(value, max) {
    const text = normalizeText(value, max);
    return text || null;
}

function attachAd(db, mediaId, meta = {}, now = Date.now()) {
    const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM ads').get();
    const nextOrder = Number(maxRow && maxRow.max_order) + 1;
    const info = db
        .prepare(
            `INSERT INTO ads (media_id, emoji, nickname, link_url, enabled, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            Number(mediaId),
            normalizeNullable(meta.emoji, 64),
            normalizeText(meta.nickname, 32),
            normalizeNullable(meta.linkUrl, 1000),
            meta.enabled === false ? 0 : 1,
            nextOrder,
            now,
            now
        );
    return Number(info.lastInsertRowid);
}

function getAdRow(db, id) {
    return db.prepare('SELECT * FROM ads WHERE id = ?').get(Number(id)) || null;
}

function getAdByMediaId(db, mediaId) {
    return db.prepare('SELECT * FROM ads WHERE media_id = ?').get(Number(mediaId)) || null;
}

function listAdRows(db) {
    return db.prepare('SELECT * FROM ads ORDER BY sort_order ASC, id ASC').all();
}

function listActiveAdMediaRows(db) {
    return db
        .prepare(
            `SELECT m.*, a.id AS ad_id, a.emoji AS ad_emoji, a.nickname AS ad_nickname,
                    a.link_url AS ad_link_url, a.sort_order AS ad_sort_order
             FROM ads a
             JOIN media m ON m.id = a.media_id
             WHERE a.enabled = 1
               AND m.kind = 'intro'
               AND m.status = 'ready'
               AND m.duration_sec > 0
             ORDER BY a.sort_order ASC, a.id ASC`
        )
        .all();
}

function getAdMediaRow(db, mediaId) {
    return (
        db
            .prepare(
                `SELECT m.*, a.id AS ad_id, a.emoji AS ad_emoji, a.nickname AS ad_nickname,
                        a.link_url AS ad_link_url, a.sort_order AS ad_sort_order
                 FROM ads a
                 JOIN media m ON m.id = a.media_id
                 WHERE a.media_id = ?`
            )
            .get(Number(mediaId)) || null
    );
}

function updateAd(db, id, patch = {}, now = Date.now()) {
    const row = getAdRow(db, id);
    if (!row) throw new HttpError(404, 'AD_NOT_FOUND', 'Реклама не найдена');
    const fields = [];
    const values = [];
    if (patch.emoji !== undefined) {
        fields.push('emoji = ?');
        values.push(normalizeNullable(patch.emoji, 64));
    }
    if (patch.nickname !== undefined) {
        fields.push('nickname = ?');
        values.push(normalizeText(patch.nickname, 32));
    }
    if (patch.linkUrl !== undefined) {
        fields.push('link_url = ?');
        values.push(normalizeNullable(patch.linkUrl, 1000));
    }
    if (patch.enabled !== undefined) {
        fields.push('enabled = ?');
        values.push(patch.enabled ? 1 : 0);
    }
    if (!fields.length) return getAdRow(db, id);
    fields.push('updated_at = ?');
    values.push(now, row.id);
    db.prepare(`UPDATE ads SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return getAdRow(db, row.id);
}

function reorderAds(db, ids, now = Date.now()) {
    const current = listAdRows(db).map((row) => row.id);
    const next = ids.map(Number);
    if (next.length !== current.length) {
        throw new HttpError(400, 'BAD_AD_ORDER', 'Некорректный порядок рекламы');
    }
    const currentSet = new Set(current);
    const nextSet = new Set(next);
    if (nextSet.size !== next.length) {
        throw new HttpError(400, 'BAD_AD_ORDER', 'В порядке рекламы есть повторяющиеся элементы');
    }
    if (next.some((id) => !currentSet.has(id)) || current.some((id) => !nextSet.has(id))) {
        throw new HttpError(400, 'BAD_AD_ORDER', 'Список рекламы изменился. Обновите страницу');
    }
    const tx = db.transaction(() => {
        const update = db.prepare('UPDATE ads SET sort_order = ?, updated_at = ? WHERE id = ?');
        next.forEach((id, index) => update.run(index + 1, now, id));
    });
    tx();
    return listAdRows(db);
}

function parseAdQueue(value) {
    if (!value) return [];
    try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(Number).filter((id) => Number.isInteger(id) && id > 0);
    } catch {
        return [];
    }
}

module.exports = {
    attachAd,
    getAdRow,
    getAdByMediaId,
    listAdRows,
    listActiveAdMediaRows,
    getAdMediaRow,
    updateAd,
    reorderAds,
    parseAdQueue
};
