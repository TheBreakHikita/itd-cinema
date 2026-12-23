function createPresence() {
    const users = new Map();

    function add(socketId, user) {
        users.set(socketId, {
            id: socketId,
            nickname: user.nickname,
            emoji: user.emoji || null,
            ip: user.ip || '',
            browser: user.browser || '',
            connectedAt: user.connectedAt || Date.now()
        });
        return users.get(socketId);
    }

    function remove(socketId) {
        return users.delete(socketId);
    }

    function list() {
        return Array.from(users.values()).sort((a, b) => a.connectedAt - b.connectedAt);
    }

    function count() {
        return users.size;
    }

    return { add, remove, list, count };
}

module.exports = { createPresence };
