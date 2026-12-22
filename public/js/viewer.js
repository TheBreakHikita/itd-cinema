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
    const localPauseOverlay = $('#local-pause-overlay');
    const localResumeBtn = $('#local-resume-btn');
    const playerControls = $('#player-controls');
    const playPauseBtn = $('#play-pause-btn');
    const fullscreenBtn = $('#fullscreen-btn');
    const nowTitle = $('#now-title');
    const nowMeta = $('#now-meta');
    const nowStatus = $('#now-status');
    const chatPanel = $('#chat-panel');
    const chatMessages = $('#chat-messages');
    const chatHistoryLoader = $('#chat-history-loader');
    const chatHistoryStart = $('#chat-history-start');
    const chatEmpty = $('#chat-empty');
    const chatNewBtn = $('#chat-new-btn');
    const chatCompactBtn = $('#chat-compact-btn');
    const chatForm = $('#chat-form');
    const chatInput = $('#chat-input');
    const sendBtn = $('#send-btn');
    const chatError = $('#chat-error');
    const chatPanelStatus = $('#chat-panel-status');
    const chatRestriction = $('#chat-restriction');
    const onlineCount = $('#online-count');

    const CHAT_PAGE_SIZE = 50;
    const CHAT_COMPACT_KEY = 'itd_chat_compact';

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
    let retryJoinTimer = null;

    let chatHasMore = false;
    let chatOldestId = null;
    let chatLoadingOlder = false;
    let chatLoadFailed = false;
    let chatEpoch = 0;
    let chatCompact = false;
    try {
        chatCompact = localStorage.getItem(CHAT_COMPACT_KEY) === '1';
    } catch {
        chatCompact = false;
    }

    let localPaused = false;
    let pseudoFullscreen = false;
    let controlsHideTimer = null;

    const socket = socketIo();
    const clock = createClock(socket);

    video.controls = false;
    video.disablePictureInPicture = true;

    function colorForNickname(name) {
        const normalized = String(name || '').trim().toLocaleLowerCase('ru-RU');
        let hash = 2166136261;
        for (let i = 0; i < normalized.length; i += 1) {
            hash ^= normalized.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        const hue = (hash >>> 0) % 360;
        return `hsl(${hue} 78% 68%)`;
    }

    // --- Чат: компактный вид ---
    function applyChatCompact() {
        chatPanel.classList.toggle('is-compact', chatCompact);
        chatCompactBtn.setAttribute('aria-pressed', String(chatCompact));
        const label = chatCompactBtn.querySelector('.chat-compact-label');
        if (label) label.textContent = chatCompact ? 'Обычный' : 'Компактно';
        const title = chatCompact ? 'Обычный вид чата' : 'Компактный вид чата';
        chatCompactBtn.title = title;
        chatCompactBtn.setAttribute('aria-label', title);
    }

    // --- Чат: история и прокрутка ---
    function isChatNearBottom(threshold = 80) {
        const distance = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight;
        return distance <= threshold;
    }

    function scrollChatToBottom() {
        chatMessages.scrollTop = chatMessages.scrollHeight;
        chatNewBtn.classList.add('hidden');
    }

    function updateChatEmptyState() {
        chatEmpty.classList.toggle('hidden', Boolean(chatMessages.querySelector('.message')));
    }

    function updateChatHistoryMarkers() {
        chatHistoryLoader.classList.toggle('hidden', !chatLoadingOlder);
        const hasMessages = Boolean(chatMessages.querySelector('.message'));
        chatHistoryStart.classList.toggle('hidden', chatLoadingOlder || chatHasMore || !hasMessages);
    }

    function buildMessageNode(msg) {
        const div = document.createElement('div');
        div.className = 'message';
        div.dataset.messageId = String(msg.id);
        const author = document.createElement('strong');
        author.className = 'message-author';
        author.textContent = `${msg.nickname}:`;
        author.style.color = colorForNickname(msg.nickname);
        const text = document.createElement('span');
        text.className = 'message-text';
        text.textContent = ` ${msg.text}`;
        div.appendChild(author);
        div.appendChild(text);
        return div;
    }

    function addMessageToChat(msg, { incrementUnread = true, forceScroll = false } = {}) {
        if (!msg) return;
        if (chatMessages.querySelector(`[data-message-id="${msg.id}"]`)) return;
        const wasNearBottom = isChatNearBottom();
        chatMessages.appendChild(buildMessageNode(msg));
        if (chatOldestId === null || Number(msg.id) < chatOldestId) chatOldestId = Number(msg.id);
        updateChatEmptyState();
        if (forceScroll || wasNearBottom) {
            scrollChatToBottom();
        } else if (incrementUnread) {
            chatNewBtn.classList.remove('hidden');
        }
    }

    function renderChatMessages(messages, hasMore = false) {
        chatEpoch += 1;
        chatLoadingOlder = false;
        chatLoadFailed = false;
        chatHasMore = Boolean(hasMore);
        chatOldestId = null;
        chatMessages.querySelectorAll('.message').forEach((node) => node.remove());
        chatNewBtn.classList.add('hidden');
        for (const message of messages || []) {
            addMessageToChat(message, { incrementUnread: false });
        }
        const first = chatMessages.querySelector('.message');
        chatOldestId = first ? Number(first.dataset.messageId) : null;
        updateChatEmptyState();
        scrollChatToBottom();
        updateChatHistoryMarkers();
        if (chatHasMore) setTimeout(maybeFillChat, 0);
    }

    function clearChatView() {
        chatEpoch += 1;
        chatLoadingOlder = false;
        chatLoadFailed = false;
        chatHasMore = false;
        chatOldestId = null;
        chatMessages.querySelectorAll('.message').forEach((node) => node.remove());
        chatNewBtn.classList.add('hidden');
        updateChatEmptyState();
        updateChatHistoryMarkers();
    }

    function prependMessages(messages) {
        const existingIds = new Set(
            Array.from(chatMessages.querySelectorAll('.message')).map((node) => Number(node.dataset.messageId))
        );
        const unique = (messages || []).filter((msg) => msg && !existingIds.has(Number(msg.id)));
        if (!unique.length) return;
        const previousHeight = chatMessages.scrollHeight;
        const previousTop = chatMessages.scrollTop;
        const first = chatMessages.querySelector('.message');
        for (const msg of unique) {
            const node = buildMessageNode(msg);
            if (first) chatMessages.insertBefore(node, first);
            else chatMessages.appendChild(node);
        }
        const firstNow = chatMessages.querySelector('.message');
        if (firstNow) chatOldestId = Number(firstNow.dataset.messageId);
        updateChatEmptyState();
        chatMessages.scrollTop = previousTop + (chatMessages.scrollHeight - previousHeight);
    }

    async function loadOlderMessages() {
        if (chatLoadingOlder || !chatHasMore || !chatOldestId) return;
        const epoch = chatEpoch;
        chatLoadingOlder = true;
        chatLoadFailed = false;
        updateChatHistoryMarkers();
        try {
            const data = await api(
                `/api/public/chat/messages?before=${encodeURIComponent(chatOldestId)}&limit=${CHAT_PAGE_SIZE}`
            );
            if (epoch !== chatEpoch) return;
            prependMessages(data && data.messages);
            chatHasMore = Boolean(data && data.hasMore);
        } catch {
            if (epoch !== chatEpoch) return;
            chatLoadFailed = true;
            showToast('Не удалось загрузить старые сообщения', 'error', 3000);
        } finally {
            if (epoch === chatEpoch) {
                chatLoadingOlder = false;
                updateChatHistoryMarkers();
                if (!chatLoadFailed) setTimeout(maybeFillChat, 0);
            }
        }
    }

    function maybeFillChat() {
        if (chatLoadingOlder || chatLoadFailed || !chatHasMore || !chatOldestId) return;
        if (chatMessages.clientHeight <= 0) return;
        if (chatMessages.scrollHeight <= chatMessages.clientHeight + 4) loadOlderMessages();
    }

    // --- Настройки и ограничения ---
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
        resetLocalPause();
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
        scrollChatToBottom();
        setTimeout(() => {
            scrollChatToBottom();
            maybeFillChat();
        }, 0);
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

    // --- Плеер ---
    function isPlaybackActive() {
        return Boolean(desired && desired.active);
    }

    function showGate() {
        if (localPaused || !desired || !desired.active || !desired.isPlaying) return;
        gateVisible = true;
        autoplayGate.classList.remove('hidden');
    }

    function hideGate() {
        gateVisible = false;
        autoplayGate.classList.add('hidden');
    }

    function showLoading(show) {
        videoLoading.classList.toggle('hidden', !show || localPaused);
    }

    function updatePlayerControls() {
        const active = isPlaybackActive();
        playerControls.classList.toggle('hidden', !active);
        if (!active) {
            videoWrap.classList.remove('controls-visible');
            clearTimeout(controlsHideTimer);
        }
        const paused = localPaused || !active || !desired || !desired.isPlaying || video.paused;
        playerControls.dataset.paused = String(Boolean(paused));
        const canToggle = active && Boolean(desired && desired.isPlaying);
        playPauseBtn.disabled = !canToggle && !localPaused;
        const label = localPaused ? 'Продолжить' : 'Пауза';
        playPauseBtn.setAttribute('aria-label', label);
        playPauseBtn.title = label;
    }

    function showPlayerControls({ autoHide = true } = {}) {
        if (!isPlaybackActive()) return;
        playerControls.classList.remove('hidden');
        videoWrap.classList.add('controls-visible');
        clearTimeout(controlsHideTimer);
        if (autoHide && !localPaused && desired.isPlaying && !video.paused) {
            controlsHideTimer = setTimeout(() => {
                if (playerControls.contains(document.activeElement)) return;
                videoWrap.classList.remove('controls-visible');
            }, 3000);
        }
    }

    function resetLocalPause() {
        localPaused = false;
        localPauseOverlay.classList.add('hidden');
        updatePlayerControls();
    }

    function pauseLocalPlayback() {
        if (localPaused || !desired || !desired.active || !desired.isPlaying) return;
        localPaused = true;
        hideGate();
        showLoading(false);
        localPauseOverlay.classList.remove('hidden');
        try {
            video.pause();
        } catch {
            // ignore
        }
        updatePlayerControls();
        showPlayerControls({ autoHide: false });
    }

    function resumeLocalPlayback() {
        if (!localPaused) return;
        localPaused = false;
        localPauseOverlay.classList.add('hidden');
        updatePlayerControls();
        if (desired && desired.active && desired.isPlaying) {
            syncNow(true);
            if (video.paused) tryPlay();
        }
        showPlayerControls();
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
        if (localPaused || !desired || !desired.active || !desired.isPlaying) return;
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') {
            promise.catch(() => {
                if (!localPaused && desired && desired.active && desired.isPlaying) showGate();
            });
        }
    }

    function syncNow(force = false) {
        if (!desired || !desired.active) {
            showLoading(false);
            return;
        }
        if (localPaused) {
            hideGate();
            showLoading(false);
            if (!video.paused) {
                try {
                    video.pause();
                } catch {
                    // ignore
                }
            }
            updatePlayerControls();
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
        updatePlayerControls();
    }

    function getFullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement || null;
    }

    function isFullscreenActive() {
        return getFullscreenElement() === videoWrap || pseudoFullscreen;
    }

    function syncFullscreenUi() {
        const active = isFullscreenActive();
        videoWrap.classList.toggle('is-pseudo-fullscreen', pseudoFullscreen);
        document.documentElement.classList.toggle('has-pseudo-fullscreen', pseudoFullscreen);
        playerControls.dataset.fullscreen = String(active);
        const label = active ? 'Выйти из полного экрана' : 'На весь экран';
        fullscreenBtn.setAttribute('aria-label', label);
        fullscreenBtn.title = label;
        if (active) showPlayerControls({ autoHide: false });
    }

    async function enterFullscreen() {
        const request = videoWrap.requestFullscreen || videoWrap.webkitRequestFullscreen;
        if (request) {
            try {
                const result = request.call(videoWrap);
                if (result && typeof result.then === 'function') await result;
                syncFullscreenUi();
                return;
            } catch {
                // CSS fallback ниже
            }
        }
        pseudoFullscreen = true;
        syncFullscreenUi();
    }

    async function exitFullscreen() {
        if (pseudoFullscreen) {
            pseudoFullscreen = false;
            syncFullscreenUi();
        }
        if (getFullscreenElement() === videoWrap) {
            const exit = document.exitFullscreen || document.webkitExitFullscreen;
            if (exit) {
                try {
                    const result = exit.call(document);
                    if (result && typeof result.then === 'function') await result;
                } catch {
                    // ignore
                }
            }
        }
        syncFullscreenUi();
    }

    function toggleFullscreen() {
        if (isFullscreenActive()) exitFullscreen();
        else enterFullscreen();
    }

    function applyPlayback(state, { immediate = true } = {}) {
        desired = state;
        if (!state || !state.active) {
            resetLocalPause();
            hideGate();
            showLoading(false);
            videoWrap.classList.remove('is-active');
            if (!video.paused) {
                try {
                    video.pause();
                } catch {
                    // ignore
                }
            }
            if (isFullscreenActive()) exitFullscreen();
            videoIdle.classList.remove('hidden');
            nowTitle.textContent = 'Показ не идёт';
            nowMeta.textContent = `${settings.hallName} · совместный просмотр`;
            nowStatus.textContent = 'Свободно';
            nowStatus.className = 'badge badge-idle';
            updatePlayerControls();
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
            resetLocalPause();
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
        updatePlayerControls();
        showPlayerControls();
        if (immediate) syncNow(true);
    }

    // --- Состояние ---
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
            renderChatMessages(data.chat ? data.chat.messages : [], Boolean(data.chat && data.chat.hasMore));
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

    // --- События видео и плеера ---
    video.addEventListener('loadedmetadata', () => syncNow(true));
    video.addEventListener('canplay', () => {
        showLoading(false);
        syncNow(false);
    });
    video.addEventListener('playing', () => {
        hideGate();
        showLoading(false);
        updatePlayerControls();
        showPlayerControls();
    });
    video.addEventListener('play', () => {
        updatePlayerControls();
        showPlayerControls();
    });
    video.addEventListener('waiting', () => {
        if (desired && desired.active && desired.isPlaying && !localPaused) showLoading(true);
    });
    video.addEventListener('seeked', () => syncNow(false));
    video.addEventListener('pause', () => {
        updatePlayerControls();
        if (localPaused) return;
        if (desired && desired.active && desired.isPlaying && !video.ended && !gateVisible) {
            setTimeout(() => {
                if (!localPaused && desired && desired.active && desired.isPlaying && video.paused) tryPlay();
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
        if (localPaused) return;
        hideGate();
        tryPlay();
        setTimeout(() => syncNow(true), 150);
    });

    playPauseBtn.addEventListener('click', () => {
        if (localPaused) resumeLocalPlayback();
        else pauseLocalPlayback();
        showPlayerControls();
    });
    localResumeBtn.addEventListener('click', () => resumeLocalPlayback());
    fullscreenBtn.addEventListener('click', () => toggleFullscreen());

    videoWrap.addEventListener('pointermove', () => showPlayerControls());
    videoWrap.addEventListener('pointerdown', () => showPlayerControls());
    videoWrap.addEventListener('mouseenter', () => showPlayerControls());

    document.addEventListener('fullscreenchange', () => syncFullscreenUi());
    document.addEventListener('webkitfullscreenchange', () => syncFullscreenUi());

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && pseudoFullscreen) exitFullscreen();
        if (e.key === 'Escape' && getFullscreenElement() === videoWrap) exitFullscreen();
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

    // --- Чат ---
    chatCompactBtn.addEventListener('click', () => {
        chatCompact = !chatCompact;
        try {
            localStorage.setItem(CHAT_COMPACT_KEY, chatCompact ? '1' : '0');
        } catch {
            // localStorage may be unavailable
        }
        applyChatCompact();
    });

    chatNewBtn.addEventListener('click', scrollChatToBottom);

    chatMessages.addEventListener('scroll', () => {
        if (isChatNearBottom()) chatNewBtn.classList.add('hidden');
        if (chatMessages.scrollTop <= 80) loadOlderMessages();
    });

    chatInput.addEventListener('focus', () => {
        document.body.classList.add('chat-input-focused');
        if (isChatNearBottom()) scrollChatToBottom();
    });
    chatInput.addEventListener('blur', () => document.body.classList.remove('chat-input-focused'));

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
            scrollChatToBottom();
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

    socket.on('chat:message', (message) => {
        addMessageToChat(message, { incrementUnread: true });
    });

    socket.on('chat:deleted', (payload) => {
        if (!payload) return;
        const node = chatMessages.querySelector(`[data-message-id="${payload.id}"]`);
        if (!node) return;
        const wasNearBottom = isChatNearBottom();
        node.remove();
        if (Number(payload.id) === chatOldestId) {
            const first = chatMessages.querySelector('.message');
            chatOldestId = first ? Number(first.dataset.messageId) : null;
        }
        updateChatEmptyState();
        updateChatHistoryMarkers();
        if (wasNearBottom && chatMessages.querySelector('.message')) scrollChatToBottom();
    });

    socket.on('chat:cleared', () => {
        clearChatView();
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
        }
    });

    // --- Старт ---
    (async function init() {
        applyChatCompact();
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
            renderChatMessages(data.chat ? data.chat.messages : [], Boolean(data.chat && data.chat.hasMore));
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
