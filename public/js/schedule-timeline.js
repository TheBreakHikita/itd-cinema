(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ITD_TIMELINE = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const MINUTES_PER_DAY = 24 * 60;
    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    const MONTHS_GENITIVE = [
        'января',
        'февраля',
        'марта',
        'апреля',
        'мая',
        'июня',
        'июля',
        'августа',
        'сентября',
        'октября',
        'ноября',
        'декабря'
    ];
    const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

    function pad2(value) {
        return String(value).padStart(2, '0');
    }

    function parseDayKey(dayKey) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''));
        if (!match) return null;
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        const ms = Date.UTC(year, month - 1, day);
        const check = new Date(ms);
        if (
            check.getUTCFullYear() !== year ||
            check.getUTCMonth() !== month - 1 ||
            check.getUTCDate() !== day
        ) {
            return null;
        }
        return { year, month, day, ms };
    }

    function dayKeyOrdinal(dayKey) {
        const parsed = parseDayKey(dayKey);
        if (!parsed) return null;
        return Math.round(parsed.ms / MS_PER_DAY);
    }

    function shiftDayKey(dayKey, delta) {
        const parsed = parseDayKey(dayKey);
        if (!parsed) return String(dayKey || '');
        const days = Number(delta) || 0;
        const date = new Date(parsed.ms + days * MS_PER_DAY);
        return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
    }

    function safeTimeZone(timezone) {
        const value = String(timezone || '').trim();
        if (value) {
            try {
                new Intl.DateTimeFormat('ru-RU', { timeZone: value }).format(new Date());
                return value;
            } catch {
                // fall through to default
            }
        }
        return 'Europe/Moscow';
    }

    function localParts(ms, timezone) {
        const formatter = new Intl.DateTimeFormat('en-GB', {
            timeZone: safeTimeZone(timezone),
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        });
        const parts = {};
        for (const part of formatter.formatToParts(new Date(ms))) {
            if (part.type !== 'literal') parts[part.type] = part.value;
        }
        const year = Number(parts.year);
        const month = Number(parts.month);
        const day = Number(parts.day);
        const hour = Number(parts.hour) % 24;
        const minute = Number(parts.minute);
        const second = Number(parts.second);
        return {
            dayKey: `${year}-${pad2(month)}-${pad2(day)}`,
            year,
            month,
            day,
            hour,
            minute,
            second,
            minutes: hour * 60 + minute + second / 60
        };
    }

    function localMinutes(ms, timezone) {
        return localParts(ms, timezone).minutes;
    }

    function dayWord(count) {
        const abs = Math.abs(count);
        const mod10 = abs % 10;
        const mod100 = abs % 100;
        if (mod10 === 1 && mod100 !== 11) return 'день';
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'дня';
        return 'дней';
    }

    function formatClock(minutes) {
        const value = Number(minutes);
        if (!Number.isFinite(value)) return '';
        const rounded = Math.floor(value + 1e-6);
        const dayOffset = Math.floor(rounded / MINUTES_PER_DAY);
        const local = ((rounded % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
        const hour = Math.floor(local / 60);
        const minute = local % 60;
        const text = `${pad2(hour)}:${pad2(minute)}`;
        if (dayOffset === 0) return text;
        if (dayOffset > 0) return `${text} (+${dayOffset} ${dayWord(dayOffset)})`;
        const abs = Math.abs(dayOffset);
        return `${text} (−${abs} ${dayWord(abs)})`;
    }

    function formatDayKeyLabel(dayKey, todayKey) {
        const parsed = parseDayKey(dayKey);
        if (!parsed) return String(dayKey || '');
        const today = parseDayKey(todayKey);
        const date = new Date(parsed.ms);
        const weekday = WEEKDAYS[date.getUTCDay()];
        let prefix = '';
        if (today) {
            const diff = dayKeyOrdinal(dayKey) - dayKeyOrdinal(todayKey);
            if (diff === 0) prefix = 'Сегодня, ';
            else if (diff === 1) prefix = 'Завтра, ';
            else if (diff === -1) prefix = 'Вчера, ';
        }
        const yearPart = !today || today.year !== parsed.year ? ` ${parsed.year}` : '';
        return `${prefix}${parsed.day} ${MONTHS_GENITIVE[parsed.month - 1]}${yearPart}, ${weekday}`;
    }

    function colorForIndex(index, total) {
        const count = Math.max(1, Math.floor(Number(total) || 1));
        const position = Math.max(0, Math.floor(Number(index) || 0));
        const hue = (150 + (position * 360) / count) % 360;
        return `hsl(${Math.round(hue)} 68% 56%)`;
    }

    function screeningTitle(item) {
        return String(
            item.title || item.titleOverride || item.mediaTitle || 'Без названия'
        ).trim() || 'Без названия';
    }

    function buildDayLayout({ screenings, dayKey, timezone } = {}) {
        const selectedOrdinal = dayKeyOrdinal(dayKey);
        if (selectedOrdinal === null || !Array.isArray(screenings)) {
            return { dayKey: String(dayKey || ''), items: [], lanes: 0 };
        }
        const zone = safeTimeZone(timezone);
        const items = [];
        for (const screening of screenings) {
            if (!screening) continue;
            if (!screening.mediaId) continue;
            if (!['scheduled', 'playing', 'completed'].includes(screening.status)) continue;
            const durationSec = Number(screening.durationSec);
            if (!Number.isFinite(durationSec) || durationSec <= 0) continue;
            const rawStart = screening.startsAt;
            const startMs =
                typeof rawStart === 'number' ? rawStart : typeof rawStart === 'string' && rawStart ? Date.parse(rawStart) : NaN;
            if (!Number.isFinite(startMs)) continue;
            const endMs = startMs + durationSec * 1000;
            const startParts = localParts(startMs, zone);
            const endParts = localParts(endMs, zone);
            const startDayOrdinal = dayKeyOrdinal(startParts.dayKey);
            const endDayOrdinal = dayKeyOrdinal(endParts.dayKey);
            if (startDayOrdinal === null || endDayOrdinal === null) continue;
            const actualStartMin = (startDayOrdinal - selectedOrdinal) * MINUTES_PER_DAY + startParts.minutes;
            const actualEndMin = (endDayOrdinal - selectedOrdinal) * MINUTES_PER_DAY + endParts.minutes;
            if (actualEndMin <= 0 || actualStartMin >= MINUTES_PER_DAY) continue;
            const startMin = Math.max(0, actualStartMin);
            const endMin = Math.min(MINUTES_PER_DAY, actualEndMin);
            if (endMin <= startMin) continue;
            items.push({
                id: screening.id,
                title: screeningTitle(screening),
                status: screening.status,
                durationSec,
                startsAt: startMs,
                endsAt: endMs,
                startMin,
                endMin,
                actualStartMin,
                actualEndMin,
                continuedFromPrevDay: actualStartMin < 0,
                continuesNextDay: actualEndMin > MINUTES_PER_DAY,
                lane: 0,
                color: ''
            });
        }
        items.sort((a, b) => {
            if (a.startMin !== b.startMin) return a.startMin - b.startMin;
            if (a.endMin !== b.endMin) return a.endMin - b.endMin;
            return Number(a.id || 0) - Number(b.id || 0);
        });
        const laneEnds = [];
        for (const item of items) {
            let lane = laneEnds.findIndex((end) => end <= item.startMin);
            if (lane === -1) {
                lane = laneEnds.length;
                laneEnds.push(item.endMin);
            } else {
                laneEnds[lane] = item.endMin;
            }
            item.lane = lane;
        }
        items.forEach((item, index) => {
            item.color = colorForIndex(index, items.length);
        });
        return { dayKey, items, lanes: laneEnds.length };
    }

    return {
        MINUTES_PER_DAY,
        shiftDayKey,
        dayKeyOrdinal,
        localParts,
        localMinutes,
        formatClock,
        formatDayKeyLabel,
        colorForIndex,
        buildDayLayout
    };
});
