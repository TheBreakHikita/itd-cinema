#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const data = require(path.join(root, 'node_modules', 'emojibase-data', 'ru', 'data.json'));
const messages = require(path.join(root, 'node_modules', 'emojibase-data', 'ru', 'messages.json'));

const groupInfo = new Map(
    (messages.groups || [])
        .filter((group) => group.key !== 'component')
        .map((group) => [group.order, group])
);

function capitalize(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    return value.charAt(0).toLocaleUpperCase('ru-RU') + value.slice(1);
}

function emojiFromHexcode(hexcode) {
    const parts = String(hexcode || '')
        .split('-')
        .map((part) => part.trim())
        .filter((part) => /^[0-9a-f]+$/i.test(part))
        .map((part) => parseInt(part, 16));
    if (!parts.length || parts.some((code) => !Number.isFinite(code))) return '';
    try {
        return String.fromCodePoint(...parts);
    } catch {
        return '';
    }
}

function normalizeLabel(label, fallback) {
    const value = String(label || '').trim();
    return value || fallback;
}

const groups = [];
const groupMap = new Map();
const emojiSet = new Set();

function addEmoji(bucket, candidate, baseLabel, tags, sortOrder) {
    const emoji = String((candidate && candidate.emoji) || emojiFromHexcode(candidate && candidate.hexcode) || '').trim();
    if (!emoji || emojiSet.has(emoji)) return;
    emojiSet.add(emoji);
    const rawLabel = candidate && candidate.label ? candidate.label : baseLabel;
    const label = normalizeLabel(rawLabel, baseLabel);
    const hex = String((candidate && candidate.hexcode) || '').toLowerCase();
    const extraTags = Array.isArray(candidate && candidate.tags) ? candidate.tags : [];
    const searchParts = [...tags, ...extraTags, hex].filter(Boolean);
    bucket.emojis.push({
        e: emoji,
        l: label,
        s: searchParts.join(' '),
        o: Number(sortOrder) || 0
    });
}

for (const item of data) {
    if (!item || item.group === undefined || item.group === 2) continue;
    const info = groupInfo.get(item.group);
    if (!info) continue;
    const baseEmoji = String(item.emoji || emojiFromHexcode(item.hexcode) || '').trim();
    if (!baseEmoji) continue;
    let bucket = groupMap.get(item.group);
    if (!bucket) {
        bucket = { key: info.key, label: capitalize(info.message), emojis: [] };
        groupMap.set(item.group, bucket);
        groups.push({ order: info.order, group: bucket });
    }
    const tags = Array.isArray(item.tags)
        ? item.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim())
        : [];
    addEmoji(bucket, item, item.label || baseEmoji, tags, item.order);
    const alternative = emojiFromHexcode(item.hexcode);
    if (alternative && alternative !== baseEmoji) {
        emojiSet.add(alternative);
    }
    if (Array.isArray(item.skins)) {
        for (const skin of item.skins) {
            addEmoji(bucket, skin, item.label || baseEmoji, tags, skin.order || item.order);
        }
    }
}

groups.sort((a, b) => a.order - b.order);
for (const entry of groups) {
    entry.group.emojis.sort((a, b) => a.o - b.o);
    for (const item of entry.group.emojis) delete item.o;
}
const catalog = {
    groups: groups.map((entry) => entry.group),
    emojis: Array.from(emojiSet)
};

const output = `(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.ITD_EMOJI_DATA = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    return ${JSON.stringify(catalog)};
});
`;

fs.writeFileSync(path.join(root, 'public', 'js', 'emoji-data.js'), output, 'utf8');
console.log(
    `Каталог эмодзи: ${groups.length} групп, ${catalog.emojis.length} эмодзи, ${Math.round(Buffer.byteLength(output) / 1024)} КБ`
);
