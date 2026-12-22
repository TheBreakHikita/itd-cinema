const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createPlayback } = require('../src/playback');
const { insertMedia, insertScreening } = require('./helpers');

function setup() {
    const db = openDb(':memory:');
    const playback = createPlayback(db);
    const mediaId = insertMedia(db, { duration_sec: 100 });
    return { db, playback, mediaId };
}

test('playback: старт, расчёт позиции, пауза, продолжение, перемотка', () => {
    const { db, playback, mediaId } = setup();
    const snap = playback.start({ mediaId }, 1000);
    assert.equal(snap.active, true);
    assert.equal(snap.isPlaying, true);
    assert.equal(snap.positionSec, 0);
    assert.equal(snap.durationSec, 100);

    assert.equal(playback.getSnapshot(11000).positionSec, 10);

    const paused = playback.pause(11000);
    assert.equal(paused.isPlaying, false);
    assert.equal(paused.positionSec, 10);
    assert.equal(playback.getSnapshot(31000).positionSec, 10);

    playback.resume(31000);
    assert.equal(playback.getSnapshot(41000).positionSec, 20);

    const seeked = playback.seek(50, 41000);
    assert.equal(seeked.positionSec, 50);
    assert.equal(playback.getSnapshot(51000).positionSec, 60);

    const clamped = playback.seek(1000, 51000);
    assert.equal(clamped.active, false);
    db.close();
});

test('playback: завершение по длительности и статус сеанса', () => {
    const { db, playback, mediaId } = setup();
    const screeningId = insertScreening(db, mediaId, 1000);
    playback.start({ mediaId, screeningId }, 1000);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'playing');

    assert.equal(playback.tick(50000), false);
    assert.equal(playback.getSnapshot(50000).active, true);

    assert.equal(playback.tick(101000), true);
    const after = playback.getSnapshot(101000);
    assert.equal(after.active, false);
    assert.equal(after.mediaId, null);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(screeningId).status, 'completed');

    assert.equal(playback.tick(102000), false);
    db.close();
});

test('playback: запуск нового сеанса завершает предыдущий', () => {
    const { db, playback } = setup();
    const media2 = insertMedia(db, { title: 'Второй фильм' });
    const s1 = insertScreening(db, 1, 1000);
    const s2 = insertScreening(db, media2, 2000);
    playback.start({ mediaId: 1, screeningId: s1 }, 1000);
    playback.start({ mediaId: media2, screeningId: s2 }, 3000);
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(s1).status, 'completed');
    assert.equal(db.prepare('SELECT status FROM screenings WHERE id = ?').get(s2).status, 'playing');
    assert.equal(playback.getSnapshot(3000).mediaId, media2);
    db.close();
});

test('playback: нельзя запустить неготовый фильм', () => {
    const { db, playback } = setup();
    const queuedId = insertMedia(db, { status: 'queued', duration_sec: null });
    assert.throws(() => playback.start({ mediaId: queuedId }), /не готов/);
    assert.throws(() => playback.start({ mediaId: 9999 }), /не найден/);
    db.close();
});

test('playback: события changed и scheduleChanged', () => {
    const { db, playback, mediaId } = setup();
    const screeningId = insertScreening(db, mediaId, 1000);
    let changed = 0;
    let scheduleChanged = 0;
    playback.on('changed', () => {
        changed += 1;
    });
    playback.on('scheduleChanged', () => {
        scheduleChanged += 1;
    });
    playback.start({ mediaId, screeningId }, 1000);
    playback.pause(2000);
    playback.seek(5, 3000);
    playback.finish(4000);
    assert.equal(changed, 4);
    assert.equal(scheduleChanged, 2);
    db.close();
});
