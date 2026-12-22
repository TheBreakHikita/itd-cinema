const net = require('net');

function normalizeIp(raw) {
    let value = String(raw || '').trim();
    if (!value) return '';
    if (value.startsWith('[')) {
        const end = value.indexOf(']');
        if (end > 0) value = value.slice(1, end);
    } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) {
        value = value.slice(0, value.lastIndexOf(':'));
    }
    const zoneIndex = value.indexOf('%');
    if (zoneIndex > 0) value = value.slice(0, zoneIndex);
    if (value.toLowerCase().startsWith('::ffff:')) {
        const tail = value.slice(7);
        if (net.isIPv4(tail)) value = tail;
    }
    return value.toLowerCase();
}

function isLoopbackAddress(raw) {
    const ip = normalizeIp(raw);
    if (ip === '::1') return true;
    if (net.isIPv4(ip)) return ip.startsWith('127.');
    return false;
}

function getRequestIp(req) {
    const raw = req.ip || (req.socket && req.socket.remoteAddress) || (req.connection && req.connection.remoteAddress) || '';
    return normalizeIp(raw);
}

function getSocketIp(socket) {
    const handshake = (socket && socket.handshake) || {};
    const remote = (handshake.address || (socket.conn && socket.conn.remoteAddress) || '').toString();
    const forwarded = handshake.headers && handshake.headers['x-forwarded-for'];
    if (isLoopbackAddress(remote) && typeof forwarded === 'string' && forwarded.trim()) {
        return normalizeIp(forwarded.split(',')[0]);
    }
    return normalizeIp(remote);
}

module.exports = { normalizeIp, isLoopbackAddress, getRequestIp, getSocketIp };
