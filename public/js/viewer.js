(function () {
    'use strict';

    const { $, api, assetUrl, socketIo, formatDuration, createClock, showToast, formatRestrictionUntil, banDetailsFromError } = window.ITD;

    const siteTitle = $('#site-title');
    const loginOverlay = $('#login-overlay');
    const loginForm = $('#login-form');
    const nicknameInput = $('#nickname-input');
    const loginError = $('#login-error');
    const logoutBtn = $('#logout-btn');
    const banOverlay = $('#ban-overlay');
    const banReason = $('#ban-reason');
    const banUntil = $('#ban-until');
    const banRefreshBtn = $('#ban-refresh-btn');
    const cinemaRoom = $('#cinema-room');
    const connBanner = $('#conn-banner');
    const roomLoading = $('#room-loading');
    const video = $('#video-player');
    const videoWrap = $('#video-wrap');
    const videoIdle = $('#video-idle');
    const autoplayGate = $('#autoplay-gate');
    const videoLoading = $('#video-loading');
    const nowTitle = $('#now-title');
    const nowMeta = $('#now-meta');
    const nowStatus = $('#now-status');
    const chatMessages = $('#chat-messages');
    const chatForm = $('#chat-form');
    const chatInput = $('#chat-input');
    const sendBtn = $('#send-btn');
    const chatError = $('#chat-error');
    const chatPanelStatus = $('#chat-panel-status');
    const chatRestriction = $('#chat-restriction');
    const onlineCount = $('#online-count');
    const chatCloseBtn = $('#chat-close-btn');
    const chatToggleBtn = $('#chat-toggle-btn');
    const chatUnread = $('#chat-unread');
    const chatBackdrop = $('#chat-backdrop');

    const mobileChatQuery = window.matchMedia('(max-width: 820px)');

    let nickname = localStorage.getItem('sync_cinema_nickname') || '';
    let joined = false;
    let connectedOnce = false;
    let settings = {
        siteTitle: 'ИТД Cinema',
        hallName: 'Большой зал',
        timezone: 'Europe/Moscow',
        chatEnabled: false,
        chatSlowModeSec: 0
    };
    let desired = null;
    let currentStreamUrl = '';
    let chatErrorTimer = null;
    let gateVisible = false;
    let mutedRestriction = null;
    let muteTimer = null;
    let banActive = false;
    let chatOpen = !mobileChatQuery.matches;
    let unreadCount = 0;
    let retryJoinTimer = null;

    const socket = socketIo();
    const clock = createClock(socket);

    video.controls = false;
    video.disablePictureInPicture = true;

    function isMobileChat() {
        return mobileChatQuery.matches;
    }

    function renderUnread() {
        if (unreadCount > 0) {
            chatUnread.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
            chatUnread.classList.remove('hidden');
        } else {
            chatUnread.textContent = '0';
            chatUnread.classList.add('hidden');
        }
    }

    function setChatOpen(open, { focus = true } = {}) {
        if (!isMobileChat()) {
            chatOpen = true;
            cinemaRoom.classList.remove('chat-open');
            chatBackdrop.classList.add('hidden');
            chatToggleBtn.setAttribute('aria-expanded', 'true');
            unreadCount = 0;
            renderUnread();
            return;
        }
        chatOpen = Boolean(open);
        cinemaRoom.classList.toggle('chat-open', chatOpen);
        chatBackdrop.classList.toggle('hidden', !chatOpen);
        chatToggleBtn.setAttribute('aria-expanded', String(chatOpen));
        if (chatOpen) {
            unreadCount = 0;
            renderUnread();
            chatMessages.scrollTop = chatMessages.scrollHeight;
            if (focus && !chatInput.disabled) {
                setTimeout(() => {
                    try {
                        chatInput.focus({ preventScroll: true });
                    } catch {
                        chatInput.focus();
                    }
                }, 80);
            }
        }
    }

    function handleChatModeChange() {
        if (!isMobileChat()) {
            setChatOpen(true, { focus: false });
        } else {
            setChatOpen(false, { focus: false });
        }
    }

    function applySettings(next) {
        settings = { ...settings, ...next };
        siteTitle.textContent = settings.siteTitle;
        document.title = `${settings.siteTitle} — совместный просмотр`;
        setChatStatus(Boolean(settings.chatEnabled), Number(settings.chatSlowModeSec) || 0);
        renderChatRestriction();
        if (!desired || !desired.active) {
            nowMeta.textContent = `${settings.hallName} · совместный просмотр`;
        }
    }

    function renderChatRestriction() {
        if (!mutedRestriction) {
            chatRestriction.textContent = '';
            chatRestriction.classList.add('hidden');
            return;
        }
        const until = formatRestrictionUntil(mutedRestriction.expiresAt, settings.timezone);
        chatRestriction.textContent = `Вам выдан мут: ${mutedRestriction.reason}. Действует ${until}.`;
        chatRestriction.classList.remove('hidden');
    }

    function applyChatControls() {
        const enabled = Boolean(settings.chatEnabled);
        const muted = Boolean(mutedRestriction);
        chatInput.disabled = !enabled || muted;
        sendBtn.disabled = !enabled || muted;
        if (muted) {
            chatInput.placeholder = 'Чат недоступен: вы заглушены';
            chatPanelStatus.textContent = 'Чат: мут';
        } else if (!enabled) {
            chatInput.placeholder = 'Чат отключён администратором';
            chatPanelStatus.textContent = 'Отключён';
        } else if (Number(settings.chatSlowModeSec) > 0) {
            chatInput.placeholder = `Сообщение… (не чаще раза в ${settings.chatSlowModeSec} с)`;
            chatPanelStatus.textContent = `Включён · медленный режим ${settings.chatSlowModeSec} с`;
        } else {
            chatInput.placeholder = 'Написать сообщение…';
            chatPanelStatus.textContent = 'Включён';
        }
        renderChatRestriction();
    }

    function setChatStatus(enabled, slowModeSec) {
        settings.chatEnabled = enabled;
        settings.chatSlowModeSec = slowModeSec;
        applyChatControls();
    }

    function scheduleMuteExpiry(serverTimeMs) {
        if (muteTimer) {
            clearTimeout(muteTimer);
            muteTimer = null;
        }
        if (!mutedRestriction || !mutedRestriction.expiresAt) return;
        const serverNow = Number(serverTimeMs) || Date.now();
        const left = Math.max(0, mutedRestriction.expiresAt - serverNow) + 600;
        muteTimer = setTimeout(() => {
            mutedRestriction = null;
            applyChatControls();
            if (socket.connected && !banActive) refreshState();
        }, Math.min(left, 2147483647));
    }

    function applyRestrictionUpdate(state, { notify = true, serverTimeMs = null } = {}) {
        const nextMuted = state && state.muted ? state.muted : null;
        const previous = mutedRestriction;
        const changed =
            Boolean(previous) !== Boolean(nextMuted) ||
            (nextMuted &&
                previous &&
                (previous.reason !== nextMuted.reason ||
                    previous.expiresAt !== nextMuted.expiresAt ||
                    previous.createdAt !== nextMuted.createdAt));
        mutedRestriction = nextMuted;
        if (notify && changed) {
            if (nextMuted) {
                showToast(`Вам выдан мут. Причина: ${nextMuted.reason}`, 'error', 9000);
            } else {
                showToast('Мут снят. Чат снова доступен.', 'success');
            }
        }
        scheduleMuteExpiry(serverTimeMs || (state && state.serverTimeMs) || Date.now());
        applyChatControls();
    }

    function showBan(details) {
        if (!details) return;
        banActive = true;
        const toastBox = document.querySelector('.toast-container');
        if (toastBox) toastBox.textContent = '';
        banReason.textContent = details.reason ? `Причина: ${details.reason}` : 'Причина не указана.';
        banUntil.textContent = `Ограничение действует ${formatRestrictionUntil(details.expiresAt, settings.timezone)}.`;
        banOverlay.classList.remove('hidden');
        loginOverlay.classList.add('hidden');
        cinemaRoom.classList.add('hidden');
        logoutBtn.classList.add('hidden');
        roomLoading.classList.add('hidden');
        hideGate();
        showLoading(false);
        try {
            video.pause();
        } catch {
            // ignore
        }
    }

    function hideBan() {
        banActive = false;
        banOverlay.classList.add('hidden');
    }

    function showLoginError(message) {
        loginError.textContent = message;
        loginError.classList.remove('hidden');
    }

    function hideLoginError() {
        loginError.classList.add('hidden');
        loginError.textContent = '';
    }

    function showLoginOverlay(message) {
        if (message) showLoginError(message);
        document.documentElement.classList.remove('has-saved-nick');
        loginOverlay.classList.remove('hidden');
        cinemaRoom.classList.add('hidden');
        logoutBtn.classList.add('hidden');
        roomLoading.classList.add('hidden');
    }

    function showRoom() {
        loginOverlay.classList.add('hidden');
        cinemaRoom.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
        if (nickname) document.documentElement.classList.add('has-saved-nick');
    }

    function enterRoom(nick, { auto = false } = {}) {
        const clean = String(nick || '').trim().slice(0, 32);
        if (!clean) {
            showLoginOverlay('Пожалуйста, введите ник');
            return;
        }
        if (!socket.connected) {
            if (!auto) showLoginOverlay('Нет соединения с сервером. Подождите немного и попробуйте снова.');
            return;
        }
        if (retryJoinTimer) {
            clearTimeout(retryJoinTimer);
            retryJoinTimer = null;
        }
        socket.timeout(6000).emit('user:join', { nickname: clean }, (err, res) => {
            if (err || !res || !res.ok) {
                joined = false;
                if (res && res.code === 'IP_BANNED') {
                    showBan({ reason: res.reason, expiresAt: res.expiresAt });
                    return;
                }
                if (auto && err) {
                    connBanner.classList.remove('hidden');
                    retryJoinTimer = setTimeout(() => {
                        if (socket.connected && !joined && !banActive && nickname) enterRoom(nickname, { auto: true });
                    }, 2500);
                    return;
                }
                const message = (res && res.error) || (err ? 'Сервер не ответил. Попробуйте ещё раз.' : 'Не удалось войти в зал');
                if (auto) {
                    showLoginOverlay(message);
                } else {
                    showLoginError(message);
                }
                return;
            }
            nickname = res.nickname || clean;
            localStorage.setItem('sync_cinema_nickname', nickname);
            joined = true;
            hideLoginError();
            hideBan();
            showRoom();
        });
    }

    function showGate() {
        if (!desired || !desired.active || !desired.isPlaying) return;
        gateVisible = true;
        autoplayGate.classList.remove('hidden');
    }

    function hideGate() {
        gateVisible = false;
        autoplayGate.classList.add('hidden');
    }

    function showLoading(show) {
        videoLoading.classList.toggle('hidden', !show);
    }

    function computeTarget(state) {
        let target = Number(state.positionSec) || 0;
        if (state.isPlaying) {
            target += Math.max(0, clock.now() - Number(state.serverTimeMs || 0)) / 1000;
        }
        const duration = Number(state.durationSec) || 0;
        if (duration > 0) target = Math.min(Math.max(target, 0), duration);
        return Math.max(target, 0);
    }

    function tryPlay() {
        if (!desired || !desired.active || !desired.isPlaying) return;
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') {
            promise.catch(() => {
                if (desired && desired.active && desired.isPlaying) showGate();
            });
        }
    }

    function syncNow(force = false) {
        if (!desired || !desired.active) {
            showLoading(false);
            return;
        }
        if (video.readyState < 1 || !video.currentSrc) {
            if (desired.isPlaying) showLoading(true);
            return;
        }
        const target = computeTarget(desired);
        const diff = video.currentTime - target;

        if (desired.isPlaying) {
            const threshold = force ? 0.5 : 1.0;
            if (Math.abs(diff) > threshold && !video.seeking) {
                try {
                    video.currentTime = target;
                } catch {
                    // ignore
                }
            }
            if (video.paused) tryPlay();
            showLoading(video.readyState < 3 || video.seeking);
        } else {
            hideGate();
            if (!video.paused) video.pause();
            if (Math.abs(diff) > 0.35 && !video.seeking) {
                try {
                    video.currentTime = target;
                } catch {
                    // ignore
                }
            }
            showLoading(video.readyState < 2);
        }
    }

    function applyPlayback(state, { immediate = true } = {}) {
        desired = state;
        if (!state || !state.active) {
            hideGate();
            showLoading(false);
            video.pause();
            videoWrap.classList.remove('is-active');
            videoIdle.classList.remove('hidden');
            nowTitle.textContent = 'Показ не идёт';
            nowMeta.textContent = `${settings.hallName} · совместный просмотр`;
            nowStatus.textContent = 'Свободно';
            nowStatus.className = 'badge badge-idle';
            return;
        }

        const media = state.media || {};
        videoIdle.classList.add('hidden');
        videoWrap.classList.add('is-active');
        nowTitle.textContent = media.title || 'Фильм';
        const metaParts = [];
        if (media.genre) metaParts.push(media.genre);
        if (state.durationSec) metaParts.push(formatDuration(state.durationSec));
        metaParts.push(settings.hallName);
        nowMeta.textContent = metaParts.join(' · ');
        nowStatus.textContent = state.isPlaying ? 'Идёт показ' : 'Пауза';
        nowStatus.className = `badge ${state.isPlaying ? 'badge-live' : 'badge-paused'}`;

        if (media.streamUrl && media.streamUrl !== currentStreamUrl) {
            currentStreamUrl = media.streamUrl;
            hideGate();
            video.pause();
            video.poster = assetUrl(media.posterUrl) || '';
            video.src = assetUrl(media.streamUrl);
            video.load();
            showLoading(true);
        } else if (media.posterUrl && video.poster !== assetUrl(media.posterUrl) && video.readyState < 1) {
            video.poster = assetUrl(media.posterUrl);
        }
        if (!state.isPlaying) hideGate();
        if (immediate) syncNow(true);
    }

    function addMessageToChat(msg, { incrementUnread = true } = {}) {
        if (!msg) return;
        if (chatMessages.querySelector(`[data-message-id="${msg.id}"]`)) return;
        const div = document.createElement('div');
        div.className = 'message';
        div.dataset.messageId = String(msg.id);
        const author = document.createElement('strong');
        author.textContent = `${msg.nickname}:`;
        const text = document.createElement('span');
        text.textContent = ` ${msg.text}`;
        div.appendChild(author);
        div.appendChild(text);
        chatMessages.appendChild(div);
        if (isMobileChat() && (!chatOpen || document.hidden) && incrementUnread) {
            unreadCount += 1;
            renderUnread();
        }
        if (!isMobileChat() || chatOpen) chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    function renderChatMessages(messages) {
        chatMessages.textContent = '';
        for (const message of messages || []) addMessageToChat(message, { incrementUnread: false });
        if (!isMobileChat() || chatOpen) chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    function showChatError(message) {
        chatError.textContent = message;
        chatError.classList.remove('hidden');
        clearTimeout(chatErrorTimer);
        chatErrorTimer = setTimeout(() => chatError.classList.add('hidden'), 6000);
    }

    async function refreshState() {
        try {
            const data = await api('/api/public/state');
            hideBan();
            applySettings(data.settings || {});
            applyRestrictionUpdate(
                data.restriction || {},
                { notify: false, serverTimeMs: Number(data.serverTimeMs) || Date.now() }
            );
            applyPlayback(data.playback);
            renderChatMessages(data.chat ? data.chat.messages : []);
            setChatStatus(Boolean(data.chat && data.chat.enabled), Number(data.chat && data.chat.slowModeSec) || 0);
            roomLoading.classList.add('hidden');
            return true;
        } catch (err) {
            const ban = banDetailsFromError(err);
            if (ban) {
                showBan(ban);
            } else {
                console.error('Не удалось загрузить состояние:', err);
            }
            roomLoading.classList.add('hidden');
            return false;
        }
    }

    // --- События видео ---
    video.addEventListener('loadedmetadata', () => syncNow(true));
    video.addEventListener('canplay', () => {
        showLoading(false);
        syncNow(false);
    });
    video.addEventListener('playing', () => {
        hideGate();
        showLoading(false);
    });
    video.addEventListener('waiting', () => {
        if (desired && desired.active && desired.isPlaying) showLoading(true);
    });
    video.addEventListener('seeked', () => syncNow(false));
    video.addEventListener('pause', () => {
        if (desired && desired.active && desired.isPlaying && !video.ended && !gateVisible) {
            setTimeout(() => {
                if (desired && desired.active && desired.isPlaying && video.paused) tryPlay();
            }, 250);
        }
    });
    video.addEventListener('error', () => {
        if (desired && desired.active) {
            showLoading(false);
            hideGate();
            showToast('Не удалось загрузить видео. Попробуйте обновить страницу.', 'error');
        }
    });

    autoplayGate.addEventListener('click', () => {
        hideGate();
        tryPlay();
        setTimeout(() => syncNow(true), 150);
    });

    // --- Вход и смена ника ---
    loginForm.addEventListener('submit', (e) => {
        e.preventDefault();
        hideLoginError();
        enterRoom(nicknameInput.value);
    });

    logoutBtn.addEventListener('click', () => {
        localStorage.removeItem('sync_cinema_nickname');
        nickname = '';
        joined = false;
        document.documentElement.classList.remove('has-saved-nick');
        location.reload();
    });

    nicknameInput.addEventListener('input', hideLoginError);
    banRefreshBtn.addEventListener('click', () => location.reload());

    // --- Мобильный чат ---
    chatToggleBtn.addEventListener('click', () => setChatOpen(true));
    chatCloseBtn.addEventListener('click', () => setChatOpen(false));
    chatBackdrop.addEventListener('click', () => setChatOpen(false));
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isMobileChat() && chatOpen) setChatOpen(false);
    });
    if (typeof mobileChatQuery.addEventListener === 'function') {
        mobileChatQuery.addEventListener('change', handleChatModeChange);
    } else if (typeof mobileChatQuery.addListener === 'function') {
        mobileChatQuery.addListener(handleChatModeChange);
    }
    setChatOpen(!isMobileChat(), { focus: false });

    // --- Чат ---
    chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = chatInput.value.trim();
        if (!text) return;
        if (!socket.connected) {
            showChatError('Нет соединения с сервером');
            return;
        }
        socket.timeout(6000).emit('chat:send', { text }, (err, res) => {
            if (err) {
                showChatError('Сервер не ответил. Попробуйте ещё раз.');
                return;
            }
            if (!res || !res.ok) {
                if (res && res.code === 'MUTED' && res.restriction) {
                    applyRestrictionUpdate(res.restriction, {
                        notify: true,
                        serverTimeMs: res.restriction.serverTimeMs
                    });
                    return;
                }
                showChatError((res && res.error) || 'Не удалось отправить сообщение');
                return;
            }
            chatInput.value = '';
            chatInput.focus();
        });
    });

    // --- Socket.IO ---
    socket.on('connect', async () => {
        connBanner.classList.add('hidden');
        await clock.sync();
        syncNow(true);
        if (connectedOnce) {
            await refreshState();
        } else {
            connectedOnce = true;
        }
        if (nickname && !banActive) enterRoom(nickname, { auto: true });
    });

    socket.on('disconnect', () => {
        joined = false;
        if (!banActive) connBanner.classList.remove('hidden');
    });

    socket.on('connect_error', (err) => {
        const data = err && err.data;
        if (data && data.code === 'IP_BANNED') {
            showBan({ reason: data.reason, expiresAt: data.expiresAt });
            return;
        }
        if (!banActive) connBanner.classList.remove('hidden');
    });

    socket.on('playback:state', (state) => {
        applyPlayback(state);
    });

    socket.on('settings:updated', (next) => {
        applySettings(next || {});
    });

    socket.on('chat:status', (status) => {
        if (!status) return;
        setChatStatus(Boolean(status.enabled), Number(status.slowModeSec) || 0);
    });

    socket.on('restriction:updated', (state) => {
        if (!state) return;
        if (state.banned) {
            showBan({ reason: state.banned.reason, expiresAt: state.banned.expiresAt });
            return;
        }
        applyRestrictionUpdate(state, {
            notify: true,
            serverTimeMs: Number(state.serverTimeMs) || Date.now()
        });
    });

    socket.on('chat:message', (message) => addMessageToChat(message));

    socket.on('chat:deleted', (payload) => {
        if (!payload) return;
        const node = chatMessages.querySelector(`[data-message-id="${payload.id}"]`);
        if (node) node.remove();
    });

    socket.on('chat:cleared', () => {
        chatMessages.textContent = '';
        unreadCount = 0;
        renderUnread();
    });

    socket.on('presence:count', (count) => {
        onlineCount.textContent = `${Number(count) || 0} онлайн`;
    });

    setInterval(() => {
        if (desired && desired.active && desired.isPlaying && !document.hidden) syncNow(false);
    }, 5000);

    setInterval(() => {
        if (socket.connected) clock.sync().then(() => syncNow(true));
    }, 30000);

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            syncNow(true);
            if (socket.connected) clock.sync().then(() => syncNow(true));
            if (isMobileChat() && chatOpen) {
                unreadCount = 0;
                renderUnread();
                chatMessages.scrollTop = chatMessages.scrollHeight;
            }
        }
    });

    // --- Старт ---
    (async function init() {
        videoWrap.classList.remove('is-active');
        const hasSavedNickname = Boolean(nickname);
        if (hasSavedNickname) {
            nicknameInput.value = nickname;
            document.documentElement.classList.add('has-saved-nick');
            loginOverlay.classList.add('hidden');
            showRoom();
            roomLoading.classList.remove('hidden');
            videoIdle.classList.add('hidden');
        } else {
            document.documentElement.classList.remove('has-saved-nick');
            loginOverlay.classList.remove('hidden');
            cinemaRoom.classList.add('hidden');
        }
        try {
            const data = await api('/api/public/state');
            hideBan();
            applySettings(data.settings || {});
            applyRestrictionUpdate(
                data.restriction || {},
                { notify: false, serverTimeMs: Number(data.serverTimeMs) || Date.now() }
            );
            applyPlayback(data.playback);
            renderChatMessages(data.chat ? data.chat.messages : []);
            setChatStatus(Boolean(data.chat && data.chat.enabled), Number(data.chat && data.chat.slowModeSec) || 0);
            roomLoading.classList.add('hidden');
        } catch (err) {
            roomLoading.classList.add('hidden');
            const ban = banDetailsFromError(err);
            if (ban) {
                showBan(ban);
            } else {
                if (hasSavedNickname) {
                    videoIdle.classList.remove('hidden');
                    connBanner.classList.remove('hidden');
                }
                showToast('Не удалось загрузить данные кинотеатра', 'error');
            }
        }
        socket.connect();
    })();
})();
