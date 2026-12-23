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

const groups = [];
const groupMap = new Map();
const emojiSet = new Set();

for (const item of data) {
    if (!item || item.type !== 1 || item.group === undefined || item.group === 2) continue;
    const info = groupInfo.get(item.group);
    if (!info || !item.emoji) continue;
    let bucket = groupMap.get(item.group);
    if (!bucket) {
        bucket = { key: info.key, label: capitalize(info.message), emojis: [] };
        groupMap.set(item.group, bucket);
        groups.push({ order: info.order, group: bucket });
    }
    const tags = Array.isArray(item.tags)
        ? item.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim())
        : [];
    bucket.emojis.push({
        e: item.emoji,
        l: String(item.label || ''),
        s: [tags.join(' '), String(item.hexcode || '').toLowerCase()].filter(Boolean).join(' ')
    });
    emojiSet.add(item.emoji);
}

groups.sort((a, b) => a.order - b.order);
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
