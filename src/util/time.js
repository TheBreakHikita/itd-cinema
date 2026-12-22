const { DateTime } = require('luxon');

const LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function isValidTimezone(tz) {
    if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
        return true;
    } catch {
        return false;
    }
}

function localInputToUtcMs(local, timezone) {
    if (typeof local !== 'string' || !LOCAL_DATETIME_RE.test(local)) return null;
    const dt = DateTime.fromISO(local, { zone: timezone });
    if (!dt.isValid) return null;
    return dt.toMillis();
}

function utcMsToLocalInput(ms, timezone) {
    if (!Number.isFinite(ms)) return '';
    return DateTime.fromMillis(ms, { zone: timezone }).toFormat("yyyy-MM-dd'T'HH:mm");
}

module.exports = { LOCAL_DATETIME_RE, isValidTimezone, localInputToUtcMs, utcMsToLocalInput };
