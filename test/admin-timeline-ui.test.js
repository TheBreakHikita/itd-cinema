const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('Админка: панель 24-часовой полоски подключена во вкладке расписания', () => {
    const html = read('public/admin.html');
    const admin = read('public/js/admin.js');
    const style = read('public/style.css');
    const timeline = read('public/js/schedule-timeline.js');
    assert.match(html, /schedule-timeline\.js\?v=20261231-2/);
    assert.match(html, /admin\.js\?v=20261231-2/);
    assert.match(html, /style\.css\?v=20261231-2/);
    assert.ok(html.indexOf('schedule-timeline.js') < html.indexOf('admin.js'));
    assert.match(html, /id="timeline-prev-btn"/);
    assert.match(html, /id="timeline-next-btn"/);
    assert.match(html, /id="timeline-today-btn"/);
    assert.match(html, /id="timeline-date-label"/);
    assert.match(html, /id="schedule-timeline"/);
    assert.match(html, /id="timeline-legend"/);
    assert.match(html, /id="timeline-tooltip"/);
    assert.match(html, /Расписание на день/);
    assert.match(admin, /function renderScheduleTimeline\(\)/);
    assert.match(admin, /TIMELINE\.buildDayLayout\(/);
    assert.match(admin, /renderScheduleTimeline\(\);/);
    assert.match(admin, /if \(savedItem && savedItem\.startsAt\)/);
    assert.match(admin, /timelineDateKey = formatDateKey\(savedItem\.startsAt/);
    assert.match(admin, /function showTimelineTooltip/);
    assert.match(admin, /'Начало:'/);
    assert.match(admin, /'Конец:'/);
    assert.match(timeline, /actualStartMin/);
    assert.match(timeline, /continuedFromPrevDay/);
    assert.match(timeline, /continuesNextDay/);
    assert.match(style, /\.timeline-scroll\s*\{[^}]*overflow-x:\s*auto/s);
    assert.match(style, /\.timeline\s*\{[^}]*min-width:\s*960px/s);
    assert.match(style, /\.timeline-bar\s*\{/);
    assert.match(style, /\.timeline-legend-item\s*\{/);
    assert.match(style, /\.timeline-tooltip\s*\{[^}]*position:\s*fixed/s);
});

test('Кнопка уведомлений чата всегда подписана «Уведы»', () => {
    const html = read('public/index.html');
    const viewer = read('public/js/viewer.js');
    assert.match(html, /id="chat-sound-label"[^>]*>Уведы</);
    assert.doesNotMatch(html, /Звук вкл|Звук выкл/);
    assert.doesNotMatch(viewer, /Звук вкл|Звук выкл/);
    assert.match(viewer, /chatSoundLabel\.textContent = 'Уведы'/);
    assert.match(viewer, /'Выключить уведомления чата'/);
    assert.match(viewer, /'Включить уведомления чата'/);
    assert.match(viewer, /chatSoundBtn\.setAttribute\('aria-pressed', String\(chatSoundEnabled\)\)/);
});

test('Кнопка «Сменить ник» без синего цвета показывает выбранный смайлик или текст', () => {
    const html = read('public/index.html');
    const viewer = read('public/js/viewer.js');
    const style = read('public/style.css');
    assert.match(html, /id="nick-change-emoji"/);
    assert.match(html, /class="btn btn-secondary nick-change-btn hidden"/);
    assert.match(viewer, /const nickChangeEmoji = \$\('#nick-change-emoji'\)/);
    assert.match(viewer, /function updateNickButton\(\)/);
    assert.match(viewer, /logoutBtn\.classList\.toggle\('has-emoji', Boolean\(emoji\)\)/);
    assert.match(viewer, /nickChangeEmoji\.textContent = emoji/);
    assert.match(viewer, /nickChangeEmoji\.classList\.toggle\('hidden', !emoji\)/);
    assert.match(viewer, /updateNickButton\(\);/);
    assert.match(style, /\.nick-change-btn\.has-emoji \.label-long,\s*\.nick-change-btn\.has-emoji \.label-short\s*\{[^}]*display:\s*none/s);
    assert.doesNotMatch(
        style,
        /\.nick-change-btn[^{]*\{[^}]*(#9ecbff|rgba\(10,\s*132,\s*255|var\(--blue\))/s
    );
});
