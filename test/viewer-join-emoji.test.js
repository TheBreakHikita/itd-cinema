const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const viewerPath = path.join(__dirname, '..', 'public', 'js', 'viewer.js');
const viewerSource = fs.readFileSync(viewerPath, 'utf8');

test('viewer.js не использует серверную константу KNOWN_EMOJIS', () => {
    assert.doesNotMatch(viewerSource, /\bKNOWN_EMOJIS\b/);
    assert.doesNotMatch(viewerSource, /\bisKnownEmoji\b/);
});

test('viewer.js проверяет смайлик из ответа user:join через isValidEmoji', () => {
    assert.match(viewerSource, /function isValidEmoji\(value\)/);
    assert.match(
        viewerSource,
        /playerEmoji = isValidEmoji\(repliedEmoji\) \? repliedEmoji : '';/
    );
});

test('index.html подключает актуальную версию viewer.js', () => {
    const indexSource = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.match(indexSource, /\/js\/viewer\.js\?v=20261226-5/);
});
