#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const roots = ['server.js', 'render.js', 'src', 'shared', 'public/js', 'encoder-helper', 'test', 'scripts'];
const files = [];

function walk(target) {
    const full = path.resolve(__dirname, '..', target);
    if (!fs.existsSync(full)) return;
    const stat = fs.statSync(full);
    if (stat.isFile()) {
        if (full.endsWith('.js')) files.push(full);
        return;
    }
    for (const entry of fs.readdirSync(full)) walk(path.relative(path.resolve(__dirname, '..'), path.join(full, entry)));
}

for (const root of roots) walk(root);

let failed = 0;
for (const file of files) {
    const res = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
    if (res.status !== 0) {
        failed += 1;
        console.error(`Ошибка синтаксиса: ${path.relative(process.cwd(), file)}`);
    }
}

if (failed) {
    console.error(`Проверка не пройдена: ${failed} файл(ов) с ошибками.`);
    process.exit(1);
}
console.log(`Синтаксис в порядке: проверено ${files.length} файл(ов).`);
