const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('Ник гостя в интерфейсе: подсказка, фильтр символов и проверка перед входом', () => {
    const html = read('public/index.html');
    const viewer = read('public/js/viewer.js');
    assert.match(html, /viewer\.js\?v=20261226-5/);
    assert.match(html, /Только кириллица, латиница и цифры/);
    assert.match(viewer, /const NICKNAME_RE = \/\^\[\\p\{Script=Cyrillic\}A-Za-z0-9\]\+\$\/u/);
    assert.match(viewer, /function sanitizeNickname/);
    assert.match(viewer, /function isValidNickname/);
    assert.match(viewer, /nicknameInput\.addEventListener\('input', handleNicknameInput\)/);
    assert.match(viewer, /if \(!isValidNickname\(clean\)\)/);
    assert.match(viewer, /Ник может содержать только кириллицу, латиницу и цифры/);
});

test('Пользователи сайта в админке: кнопки удаления и очистки подключены к API', () => {
    const html = read('public/admin.html');
    const admin = read('public/js/admin.js');
    assert.match(html, /admin\.js\?v=20261226-2/);
    assert.match(html, /id="visitors-clear-btn"/);
    assert.match(html, /Очистить всех/);
    assert.match(admin, /action: 'delete-visitor'/);
    assert.match(admin, /function deleteVisitorEntry/);
    assert.match(admin, /function clearAllVisitors/);
    assert.match(admin, /\/api\/admin\/visitors\/\$\{encodeURIComponent\(id\)\}/);
    assert.match(admin, /\/api\/admin\/visitors\/clear/);
});

test('Caddy обслуживает запасной HTTPS-порт 8443', () => {
    const caddy = read('deploy/Caddyfile');
    const install = read('deploy/install.sh');
    assert.match(caddy, /https:\/\/__DOMAIN__:8443/);
    assert.match(caddy, /import common/);
    assert.match(install, /ufw allow 8443\/tcp/);
});
