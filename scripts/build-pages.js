#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_API_BASE = 'https://185.72.147.26.sslip.io:8443';
const LEGACY_API_BASE = 'https://185.72.147.26.sslip.io';

function normalizeApiBase(value) {
    const base = String(value || '').trim().replace(/\/+$/, '');
    if (!base) return DEFAULT_API_BASE;
    if (base === LEGACY_API_BASE) return DEFAULT_API_BASE;
    return base;
}

function buildPages(outDir, options = {}) {
    const target = path.resolve(outDir || path.join(ROOT_DIR, 'dist', 'github-pages'));
    const publicResolved = path.resolve(PUBLIC_DIR);
    if (target === path.parse(target).root || target === publicResolved || target === ROOT_DIR) {
        throw new Error(`Недопустимый каталог сборки: ${target}`);
    }
    const apiBase = normalizeApiBase(options.apiBase || process.env.ITD_API_BASE || DEFAULT_API_BASE);

    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(PUBLIC_DIR, target, { recursive: true, force: true });
    fs.writeFileSync(path.join(target, 'config.js'), `window.ITD_CONFIG = ${JSON.stringify({ apiBase })};\n`);

    for (const [source, route] of [
        ['admin.html', 'admin'],
        ['schedule.html', 'schedule'],
        ['queue.html', 'queue']
    ]) {
        const routeDir = path.join(target, route);
        fs.mkdirSync(routeDir, { recursive: true });
        fs.copyFileSync(path.join(PUBLIC_DIR, source), path.join(routeDir, 'index.html'));
    }

    fs.writeFileSync(path.join(target, '.nojekyll'), '');
    fs.writeFileSync(
        path.join(target, '404.html'),
        `<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="refresh" content="0; url=/">
    <title>Страница не найдена — ИТД Cinema</title>
</head>
<body>
    <p>Страница не найдена. <a href="/">Перейти на главную</a></p>
</body>
</html>
`
    );

    return { target, apiBase };
}

if (require.main === module) {
    const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT_DIR, 'dist', 'github-pages');
    const result = buildPages(outDir);
    console.log(`GitHub Pages сборка готова: ${result.target}`);
    console.log(`Адрес API: ${result.apiBase}`);
}

module.exports = { buildPages, normalizeApiBase, DEFAULT_API_BASE, LEGACY_API_BASE };
