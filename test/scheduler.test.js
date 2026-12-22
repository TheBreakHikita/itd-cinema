const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createPlayback } = require('../src/playback');
const { createScheduler } = require('../src/scheduler');
const { updateSettings } = require('../src/settings');
const { insertMedia, insertScreening } = require('./helpers');

function setup() {
    const db = openDb(':memory:');
    const media = insertMedia(db, { duration_sec: 3600 });
    const playback = createPlayback(db);
    const silent = { log() {}, warn() {}, error() {} };
    const scheduler = createScheduler({ db, playback, logger: silent });
    return { db, media, playback, scheduler };
}

test('scheduler: автостарт наступившего сеанса в свободном зале', () => {
    const { db, media, playback, scheduler } = setup();
    const screeningId = insertScreening(db, media, 10_000);
    let events = 0;
    scheduler.on('changed', () => {
        events += 1;
    });
    assert.equal(scheduler.check(9_000), false);
    assert.equal(playback.getSnapshot(9_000).active, false);

    assert.equal(scheduler.check(10_001), true);
    const snap = playback.getSnapshot(10_001);
    assert.equal(snap.active, true);
    assert.equal(snap.screeningId, screeningId);
    assert.equal(snap.isPlaying, true);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'playing');
    assert.equal(events, 1);
    db.close();
});

test('scheduler: не прерывает идущий показ и ждёт в пределах grace', () => {
    const { db, media, playback, scheduler } = setup();
    const other = insertMedia(db, { title: 'Другой фильм', duration_sec: 7200 });
    const screeningId = insertScreening(db, media, 10_000);
    playback.start({ mediaId: other }, 0);

    // Зал занят, сеанс наступил, но grace (10 минут) ещё не истёк.
    assert.equal(scheduler.check(11_000), false);
    assert.equal(playback.getSnapshot(11_000).mediaId, other);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'scheduled');

    // Через 11 минут после начала сеанса он помечается пропущенным.
    assert.equal(scheduler.check(10_000 + 11 * 60 * 1000), true);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'missed');
    assert.equal(playback.getSnapshot(10_000 + 11 * 60 * 1000).mediaId, other);
    db.close();
});

test('scheduler: после освобождения зала в пределах grace запускает пропущенный по времени сеанс', () => {
    const { db, media, playback, scheduler } = setup();
    const other = insertMedia(db, { title: 'Короткий фильм', duration_sec: 60 });
    const screeningId = insertScreening(db, media, 10_000);
    playback.start({ mediaId: other }, 0);

    assert.equal(scheduler.check(20_000), false);
    // Зал освободился через 50 секунд после начала сеанса — grace ещё не истёк.
    playback.finish(60_000);
    assert.equal(scheduler.check(60_000), true);
    const snap = playback.getSnapshot(60_000);
    assert.equal(snap.mediaId, media);
    assert.equal(snap.screeningId, screeningId);
    assert.equal(snap.isPlaying, true);
    db.close();
});

test('scheduler: сеанс без автостарта игнорируется', () => {
    const { db, media, playback, scheduler } = setup();
    const screeningId = insertScreening(db, media, 10_000, { auto_start: 0 });
    assert.equal(scheduler.check(10_001), false);
    assert.equal(playback.getSnapshot(10_001).active, false);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'scheduled');
    db.close();
});

test('scheduler: нулевой grace помечает пропущенный сеанс сразу', () => {
    const { db, media, playback, scheduler } = setup();
    updateSettings(db, { autoStartGraceMin: 0 });
    const other = insertMedia(db, { title: 'Другой фильм', duration_sec: 7200 });
    const screeningId = insertScreening(db, media, 10_000);
    playback.start({ mediaId: other }, 10_000);
    assert.equal(scheduler.check(10_001), true);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'missed');
    db.close();
});
