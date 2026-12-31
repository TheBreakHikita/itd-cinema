const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const publicDir = path.join(__dirname, '..', 'public');
const indexSource = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const styleSource = fs.readFileSync(path.join(publicDir, 'style.css'), 'utf8');
const viewerSource = fs.readFileSync(path.join(publicDir, 'js', 'viewer.js'), 'utf8');

test('index.html подключает обновлённые style.css и viewer.js', () => {
    assert.match(indexSource, /\/style\.css\?v=20261231-2/);
    assert.match(indexSource, /\/js\/viewer\.js\?v=20261231-2/);
});

test('запуск зрителя не вызывает удалённую функцию компактного чата', () => {
    assert.doesNotMatch(viewerSource, /\bapplyChatCompact\b/);
    assert.match(viewerSource, /applyChatSoundUi\(\);/);
});

test('кнопка отправки чата использует стрелку вверх вместо бумажного самолётика', () => {
    assert.doesNotMatch(indexSource, /M22 2 11 13/);
    assert.match(indexSource, /d="M12 19V5"/);
    assert.match(indexSource, /d="m5 12 7-7 7 7"/);
});

test('карточка отсчёта имеет отдельные узлы для времени и пояса', () => {
    assert.match(indexSource, /id="countdown-when-main"/);
    assert.match(indexSource, /id="countdown-zone"/);
});

test('стили карточки отсчёта адаптируются по размеру плеера', () => {
    assert.match(styleSource, /container-name:\s*player/);
    assert.match(styleSource, /@container player \(max-width:\s*640px\), \(max-height:\s*360px\)/);
    assert.match(styleSource, /@container player \(max-height:\s*205px\)/);
    assert.match(styleSource, /\.video-overlay\s*\{[^}]*overflow-y:\s*auto/s);
    assert.match(styleSource, /\.countdown-card\s*\{[^}]*margin:\s*auto/s);
});

test('время в карточке отсчёта уменьшено на 30 процентов', () => {
    assert.match(styleSource, /\.countdown-time\s*\{[^}]*font-size:\s*0\.7em/s);
});

test('анимация скрытия кнопок плеера ускорена до 0.09s', () => {
    assert.match(styleSource, /\.player-controls\s*\{[^}]*transition:\s*opacity 0\.09s ease,\s*visibility 0\.09s/s);
    assert.doesNotMatch(styleSource, /transition:\s*opacity 0\.18s ease,\s*visibility 0\.18s/);
});

test('курсор скрывается только на устройствах с точным указателем', () => {
    assert.match(styleSource, /@media \(hover: hover\) and \(pointer: fine\)/);
    assert.match(styleSource, /\.video-container\.cursor-hidden[\s\S]*?cursor:\s*none/);
    assert.match(viewerSource, /function isFinePointer\(\)/);
    assert.match(viewerSource, /videoWrap\.classList\.add\('cursor-hidden'\)/);
    assert.match(viewerSource, /videoWrap\.classList\.remove\('cursor-hidden'\)/);
});

test('чат: поле-таблетка и круглая кнопка', () => {
    assert.match(styleSource, /\.chat-input-area input\s*\{[^}]*border-radius:\s*999px/s);
    assert.match(styleSource, /\.chat-input-area \.btn-icon\s*\{[^}]*border-radius:\s*50%/s);
});

test('подпись московского пояса выводится по-русски', () => {
    assert.match(viewerSource, /МСК \+3 \(московский часовой пояс\)/);
    assert.match(viewerSource, /function formatTimezoneNote\(timeZone, targetMs\)/);
});
