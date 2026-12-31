const test = require('node:test');
const assert = require('node:assert/strict');
const timeline = require('../public/js/schedule-timeline.js');

const TZ = 'Europe/Moscow';

function msk(iso) {
    return Date.parse(iso);
}

test('24-часовая полоска: сеанс 15:00 длительностью 1:40 заканчивается в 16:40', () => {
    const layout = timeline.buildDayLayout({
        dayKey: '2026-12-31',
        timezone: TZ,
        screenings: [
            {
                id: 1,
                mediaId: 10,
                title: 'Фильм',
                status: 'scheduled',
                startsAt: msk('2026-12-31T15:00:00+03:00'),
                durationSec: 100 * 60
            }
        ]
    });
    assert.equal(layout.items.length, 1);
    assert.equal(layout.lanes, 1);
    const item = layout.items[0];
    assert.equal(item.startMin, 900);
    assert.equal(item.endMin, 1000);
    assert.equal(timeline.formatClock(item.startMin), '15:00');
    assert.equal(timeline.formatClock(item.endMin), '16:40');
    assert.ok(Math.abs(item.startMin / 1440 * 100 - 62.5) < 1e-9);
    assert.ok(Math.abs((item.endMin - item.startMin) / 1440 * 100 - 6.9444444444) < 1e-6);
    assert.equal(item.continuedFromPrevDay, false);
    assert.equal(item.continuesNextDay, false);
});

test('пересекающиеся сеансы раскладываются по разным дорожкам', () => {
    const layout = timeline.buildDayLayout({
        dayKey: '2026-12-31',
        timezone: TZ,
        screenings: [
            {
                id: 1,
                mediaId: 10,
                title: 'Первый',
                status: 'scheduled',
                startsAt: msk('2026-12-31T15:00:00+03:00'),
                durationSec: 100 * 60
            },
            {
                id: 2,
                mediaId: 11,
                title: 'Второй',
                status: 'scheduled',
                startsAt: msk('2026-12-31T15:30:00+03:00'),
                durationSec: 60 * 60
            },
            {
                id: 3,
                mediaId: 12,
                title: 'Третий',
                status: 'scheduled',
                startsAt: msk('2026-12-31T16:30:00+03:00'),
                durationSec: 30 * 60
            }
        ]
    });
    assert.equal(layout.items.length, 3);
    assert.equal(layout.lanes, 2);
    const first = layout.items.find((item) => item.id === 1);
    const second = layout.items.find((item) => item.id === 2);
    const third = layout.items.find((item) => item.id === 3);
    assert.equal(first.lane, 0);
    assert.equal(second.lane, 1);
    assert.equal(third.lane, 1);
    assert.equal(new Set(layout.items.map((item) => item.color)).size, 3);
});

test('сеанс через полночь обрезается по 24 часам, но хранит фактические время начала и конца', () => {
    const screening = {
        id: 1,
        mediaId: 10,
        title: 'Ночной',
        status: 'scheduled',
        startsAt: msk('2026-12-31T23:30:00+03:00'),
        durationSec: 2 * 60 * 60
    };
    const day = timeline.buildDayLayout({ dayKey: '2026-12-31', timezone: TZ, screenings: [screening] });
    assert.equal(day.items.length, 1);
    assert.equal(day.items[0].startMin, 1410);
    assert.equal(day.items[0].endMin, 1440);
    assert.equal(day.items[0].actualEndMin, 1530);
    assert.equal(day.items[0].continuesNextDay, true);
    assert.equal(timeline.formatClock(day.items[0].actualEndMin), '01:30 (+1 день)');

    const nextDay = timeline.buildDayLayout({ dayKey: '2027-01-01', timezone: TZ, screenings: [screening] });
    assert.equal(nextDay.items.length, 1);
    assert.equal(nextDay.items[0].startMin, 0);
    assert.equal(nextDay.items[0].endMin, 90);
    assert.equal(nextDay.items[0].actualStartMin, -30);
    assert.equal(nextDay.items[0].continuedFromPrevDay, true);
    assert.equal(timeline.formatClock(nextDay.items[0].actualStartMin), '23:30 (−1 день)');
});

test('в раскладку попадают только сеансы с фильмом, временем, длительностью и подходящим статусом', () => {
    const layout = timeline.buildDayLayout({
        dayKey: '2026-12-31',
        timezone: TZ,
        screenings: [
            {
                id: 1,
                mediaId: 10,
                title: 'Обычный',
                status: 'scheduled',
                startsAt: msk('2026-12-31T10:00:00+03:00'),
                durationSec: 3600
            },
            {
                id: 2,
                mediaId: 11,
                title: 'Завершённый',
                status: 'completed',
                startsAt: msk('2026-12-31T12:00:00+03:00'),
                durationSec: 3600
            },
            {
                id: 3,
                mediaId: 12,
                title: 'Идёт',
                status: 'playing',
                startsAt: msk('2026-12-31T14:00:00+03:00'),
                durationSec: 3600
            },
            {
                id: 4,
                mediaId: 13,
                title: 'Отменён',
                status: 'cancelled',
                startsAt: msk('2026-12-31T16:00:00+03:00'),
                durationSec: 3600
            },
            {
                id: 5,
                mediaId: 14,
                title: 'Пропущен',
                status: 'missed',
                startsAt: msk('2026-12-31T17:00:00+03:00'),
                durationSec: 3600
            },
            {
                id: 6,
                mediaId: 15,
                title: 'Без длительности',
                status: 'scheduled',
                startsAt: msk('2026-12-31T18:00:00+03:00'),
                durationSec: 0
            },
            {
                id: 7,
                mediaId: null,
                title: 'Запись афиши',
                status: 'scheduled',
                startsAt: msk('2026-12-31T19:00:00+03:00'),
                durationSec: 3600
            },
            {
                id: 8,
                mediaId: 16,
                title: 'Очередь',
                status: 'scheduled',
                startsAt: null,
                durationSec: 3600
            },
            {
                id: 9,
                mediaId: 17,
                title: 'Другой день',
                status: 'scheduled',
                startsAt: msk('2027-01-01T10:00:00+03:00'),
                durationSec: 3600
            }
        ]
    });
    assert.deepEqual(
        layout.items.map((item) => item.id).sort((a, b) => a - b),
        [1, 2, 3]
    );
});

test('даты сдвигаются по календарю, подпись знает сегодня/завтра/вчера', () => {
    assert.equal(timeline.shiftDayKey('2026-12-31', 1), '2027-01-01');
    assert.equal(timeline.shiftDayKey('2026-03-01', -1), '2026-02-28');
    assert.equal(timeline.shiftDayKey('2024-03-01', -1), '2024-02-29');
    const today = timeline.formatDayKeyLabel('2026-12-31', '2026-12-31');
    assert.match(today, /^Сегодня, 31 декабря, четверг$/);
    assert.match(timeline.formatDayKeyLabel('2027-01-01', '2026-12-31'), /^Завтра, 1 января 2027, пятница$/);
    assert.match(timeline.formatDayKeyLabel('2026-12-30', '2026-12-31'), /^Вчера, 30 декабря, среда$/);
});

test('цвета сеансов уникальны в пределах дня', () => {
    const colors = new Set();
    for (let i = 0; i < 24; i += 1) colors.add(timeline.colorForIndex(i, 24));
    assert.equal(colors.size, 24);
    assert.match(timeline.colorForIndex(0, 3), /^hsl\(\d+ 68% 56%\)$/);
});
