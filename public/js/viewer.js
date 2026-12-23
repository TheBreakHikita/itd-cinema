(function () {
    'use strict';

    const {
        $,
        api,
        assetUrl,
        socketIo,
        formatDuration,
        createClock,
        showToast,
        formatRestrictionUntil,
        banDetailsFromError,
        getAdminToken
    } = window.ITD;

    const siteTitle = $('#site-title');
    const loginOverlay = $('#login-overlay');
    const loginForm = $('#login-form');
    const nicknameInput = $('#nickname-input');
    const loginError = $('#login-error');
    const emojiPickerBtn = $('#emoji-picker-btn');
    const emojiPickerValue = $('#emoji-picker-value');
    const emojiPicker = $('#emoji-picker');
    const emojiSearch = $('#emoji-search');
    const emojiClearBtn = $('#emoji-clear-btn');
    const emojiCategories = $('#emoji-categories');
    const emojiGrid = $('#emoji-grid');
    const emojiEmpty = $('#emoji-empty');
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
    const adPill = $('#ad-pill');
    const videoIdle = $('#video-idle');
    const autoplayGate = $('#autoplay-gate');
    const videoLoading = $('#video-loading');
    const localPauseOverlay = $('#local-pause-overlay');
    const localResumeBtn = $('#local-resume-btn');
    const playerControls = $('#player-controls');
    const playPauseBtn = $('#play-pause-btn');
    const fullscreenBtn = $('#fullscreen-btn');
    const playerVolume = $('#player-volume');
    const volumeBtn = $('#volume-btn');
    const volumeSlider = $('#volume-slider');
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
    const PLAYER_VOLUME_KEY = 'itd_player_volume';
    const PLAYER_MUTED_KEY = 'itd_player_muted';
    const PLAYER_CONTROLS_HIDE_MS = 3000;
    const EMOJI_KEY = 'sync_cinema_emoji';
    const EMOJI_CATALOG = (window.ITD_EMOJI_DATA && window.ITD_EMOJI_DATA.groups) || [];
    const KNOWN_EMOJIS = new Set((window.ITD_EMOJI_DATA && window.ITD_EMOJI_DATA.emojis) || []);
    const EMOJI_GROUP_ICONS = {
        'smileys-emotion': '😀',
        'people-body': '🧑',
        'animals-nature': '🐻',
        'food-drink': '🍔',
        'travel-places': '✈️',
        activities: '⚽',
        objects: '💡',
        symbols: '🔣',
        flags: '🏳️'
    };

    let nickname = localStorage.getItem('sync_cinema_nickname') || '';
    let playerEmoji = '';
    try {
        const storedEmoji = localStorage.getItem(EMOJI_KEY) || '';
        if (KNOWN_EMOJIS.has(storedEmoji)) playerEmoji = storedEmoji;
    } catch {
        playerEmoji = '';
    }
    let emojiCategoryIndex = 0;
    let emojiSearchQuery = '';
    let emojiSearchTimer = null;
    let joined = false;
    let connectedOnce = false;
    let slotGranted = false;
    let entryInProgress = false;
    let lastPlayback = null;
    let settings = {
        siteTitle: 'ИТД Cinema',
        hallName: 'Большой зал',
        timezone: 'Europe/Moscow',
        chatEnabled: false,
        chatSlowModeSec: 0
    };
    let desired = null;
    let currentStreamUrl = '';
    let currentMediaId = null;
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
    let controlsPointerDown = false;
    let playerVolumeValue = 1;
    let playerMutedState = false;
    let volumeAdjustable = true;
    let viewportBaseHeight = 0;
    let viewportRaf = null;

    try {
        const storedVolumeRaw = localStorage.getItem(PLAYER_VOLUME_KEY);
        if (storedVolumeRaw !== null && storedVolumeRaw !== '') {
            const storedVolume = Number(storedVolumeRaw);
            if (Number.isFinite(storedVolume)) {
                playerVolumeValue = Math.min(1, Math.max(0, storedVolume));
            }
        }
        playerMutedState = localStorage.getItem(PLAYER_MUTED_KEY) === '1';
    } catch {
        playerVolumeValue = 1;
        playerMutedState = false;
    }

    function isIosDevice() {
        const ua = String(navigator.userAgent || '');
        if (/iP(hone|ad|od)/.test(ua)) return true;
        return navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1;
    }

    const socket = socketIo();
    try {
        const adminToken = getAdminToken();
        if (adminToken) socket.auth = { token: adminToken };
    } catch {
        // ignore storage errors
    }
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

    // --- Чат: смайлик перед ником ---
    function updateEmojiButton() {
        emojiPickerValue.textContent = playerEmoji || '🙂';
        emojiPickerBtn.classList.toggle('has-emoji', Boolean(playerEmoji));
        const label = playerEmoji ? `Сменить смайлик: ${playerEmoji}` : 'Выбрать смайлик';
        emojiPickerBtn.setAttribute('aria-label', label);
        emojiPickerBtn.title = label;
    }

    function persistPlayerEmoji() {
        try {
            if (playerEmoji) localStorage.setItem(EMOJI_KEY, playerEmoji);
            else localStorage.removeItem(EMOJI_KEY);
        } catch {
            // localStorage may be unavailable
        }
    }

    function selectPlayerEmoji(value) {
        const next = String(value || '').trim();
        playerEmoji = KNOWN_EMOJIS.has(next) ? next : '';
        updateEmojiButton();
        persistPlayerEmoji();
    }

    function normalizeEmojiSearch(value) {
        return String(value || '')
            .toLocaleLowerCase('ru-RU')
            .replace(/ё/g, 'е')
            .trim();
    }

    function updateEmojiCategoryTabs() {
        emojiCategories.querySelectorAll('.emoji-category-btn').forEach((btn, index) => {
            btn.setAttribute('aria-selected', String(index === emojiCategoryIndex));
        });
    }

    function buildEmojiCategoryTabs() {
        emojiCategories.textContent = '';
        EMOJI_CATALOG.forEach((group, index) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'emoji-category-btn';
            btn.setAttribute('role', 'tab');
            btn.setAttribute('aria-selected', String(index === emojiCategoryIndex));
            btn.setAttribute('aria-label', group.label || 'Категория');
            btn.title = group.label || 'Категория';
            const icon = EMOJI_GROUP_ICONS[group.key] || (group.emojis && group.emojis[0] && group.emojis[0].e) || '?';
            btn.textContent = icon;
            btn.addEventListener('click', () => {
                emojiCategoryIndex = index;
                emojiSearch.value = '';
                emojiSearchQuery = '';
                clearTimeout(emojiSearchTimer);
                updateEmojiCategoryTabs();
                renderEmojiGrid();
            });
            emojiCategories.appendChild(btn);
        });
    }

    function getEmojiItems() {
        if (emojiSearchQuery) {
            const seen = new Set();
            const result = [];
            const query = normalizeEmojiSearch(emojiSearchQuery);
            for (const group of EMOJI_CATALOG) {
                for (const item of group.emojis || []) {
                    if (seen.has(item.e)) continue;
                    const haystack = normalizeEmojiSearch(`${item.l || ''} ${item.s || ''}`);
                    if (!haystack.includes(query)) continue;
                    seen.add(item.e);
                    result.push(item);
                }
            }
            return result;
        }
        const group = EMOJI_CATALOG[emojiCategoryIndex];
        return (group && group.emojis) || [];
    }

    function renderEmojiGrid() {
        emojiGrid.textContent = '';
        const items = getEmojiItems();
        const fragment = document.createDocumentFragment();
        for (const item of items) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'emoji-option';
            btn.setAttribute('role', 'option');
            btn.setAttribute('aria-selected', String(item.e === playerEmoji));
            btn.setAttribute('aria-label', item.l || item.e);
            btn.title = item.l || item.e;
            btn.dataset.emoji = item.e;
            btn.textContent = item.e;
            fragment.appendChild(btn);
        }
        emojiGrid.appendChild(fragment);
        emojiGrid.scrollTop = 0;
        emojiEmpty.classList.toggle('hidden', items.length > 0);
    }

    function setEmojiPickerOpen(open) {
        const shouldOpen = Boolean(open) && EMOJI_CATALOG.length > 0;
        emojiPicker.classList.toggle('hidden', !shouldOpen);
        emojiPickerBtn.setAttribute('aria-expanded', String(shouldOpen));
        if (!shouldOpen) return;
        clearTimeout(emojiSearchTimer);
        emojiSearch.value = '';
        emojiSearchQuery = '';
        if (!emojiCategories.children.length) buildEmojiCategoryTabs();
        updateEmojiCategoryTabs();
        renderEmojiGrid();
        if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
            try {
                emojiSearch.focus({ preventScroll: true });
            } catch {
                emojiSearch.focus();
            }
        }
    }

    emojiPickerBtn.addEventListener('click', () => {
        setEmojiPickerOpen(emojiPicker.classList.contains('hidden'));
    });

    emojiSearch.addEventListener('input', () => {
        clearTimeout(emojiSearchTimer);
        emojiSearchTimer = setTimeout(() => {
            emojiSearchQuery = emojiSearch.value;
            renderEmojiGrid();
        }, 70);
    });

    emojiSearch.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        clearTimeout(emojiSearchTimer);
        emojiSearchQuery = emojiSearch.value;
        renderEmojiGrid();
    });

    emojiGrid.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-emoji]');
        if (!btn) return;
        selectPlayerEmoji(btn.dataset.emoji);
        setEmojiPickerOpen(false);
        nicknameInput.focus();
    });

    emojiClearBtn.addEventListener('click', () => {
        selectPlayerEmoji('');
        setEmojiPickerOpen(false);
        nicknameInput.focus();
    });

    document.addEventListener('pointerdown', (e) => {
        if (emojiPicker.classList.contains('hidden')) return;
        if (emojiPicker.contains(e.target) || emojiPickerBtn.contains(e.target)) return;
        setEmojiPickerOpen(false);
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || emojiPicker.classList.contains('hidden')) return;
        setEmojiPickerOpen(false);
        emojiPickerBtn.focus();
    });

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

    // --- Мобильная клавиатура: стабильная высота и только подъём поля ввода ---
    function syncViewport({ forceBase = false } = {}) {
        const vv = window.visualViewport;
        const height = Math.max(1, vv ? vv.height : window.innerHeight);
        const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
        if (forceBase || !viewportBaseHeight) viewportBaseHeight = height;
        const difference = viewportBaseHeight - height;
        const touchPrimary = Boolean(
            window.matchMedia && window.matchMedia('(pointer: coarse)').matches
        );
        const keyboardOpen = touchPrimary && difference > 100;
        if (!keyboardOpen) viewportBaseHeight = height;
        const keyboardInset = keyboardOpen ? Math.max(0, Math.round(difference)) : 0;
        const wasNearBottom = isChatNearBottom();
        document.documentElement.style.setProperty('--viewport-h', `${Math.round(viewportBaseHeight)}px`);
        document.documentElement.style.setProperty('--vv-top', `${offsetTop}px`);
        document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`);
        document.body.classList.toggle('keyboard-open', keyboardOpen);
        if (wasNearBottom) scrollChatToBottom();
    }

    function scheduleViewportSync() {
        if (viewportRaf !== null) return;
        viewportRaf = requestAnimationFrame(() => {
            viewportRaf = null;
            syncViewport();
        });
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
        if (msg.emoji) {
            const emoji = document.createElement('span');
            emoji.className = 'message-author-emoji';
            emoji.textContent = msg.emoji;
            emoji.setAttribute('aria-hidden', 'true');
            div.appendChild(emoji);
        }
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

    function redirectToQueue(reason) {
        const code = String(reason || '').toUpperCase();
        const param = code === 'IP_LIMIT' ? 'ip' : 'viewer';
        slotGranted = false;
        try {
            video.pause();
        } catch {
            // ignore
        }
        try {
            socket.disconnect();
        } catch {
            // ignore
        }
        location.replace(`/queue?reason=${param}`);
    }

    function scheduleAutoJoinRetry(nick) {
        connBanner.classList.remove('hidden');
        retryJoinTimer = setTimeout(() => {
            if (socket.connected && !joined && !banActive && nickname) enterRoom(nickname, { auto: true });
        }, 2500);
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
        if (entryInProgress) return;
        if (retryJoinTimer) {
            clearTimeout(retryJoinTimer);
            retryJoinTimer = null;
        }
        entryInProgress = true;
        socket.timeout(6000).emit('stream:acquire', {}, (slotErr, slotRes) => {
            if (slotErr || !slotRes) {
                entryInProgress = false;
                slotGranted = false;
                if (auto) {
                    scheduleAutoJoinRetry(clean);
                    return;
                }
                showLoginError(
                    slotErr ? 'Сервер не ответил. Попробуйте ещё раз.' : 'Не удалось получить место в зале'
                );
                return;
            }
            if (!slotRes.ok) {
                entryInProgress = false;
                slotGranted = false;
                if (slotRes.code === 'IP_BANNED') {
                    showBan({ reason: slotRes.reason, expiresAt: slotRes.expiresAt });
                    return;
                }
                if (slotRes.code === 'VIEWER_LIMIT' || slotRes.code === 'IP_LIMIT') {
                    redirectToQueue(slotRes.code);
                    return;
                }
                const message = slotRes.error || 'Не удалось войти в зал';
                if (auto) scheduleAutoJoinRetry(clean);
                else showLoginError(message);
                return;
            }
            slotGranted = true;
            socket.timeout(6000).emit('user:join', { nickname: clean, emoji: playerEmoji || null }, (err, res) => {
                entryInProgress = false;
                if (err || !res || !res.ok) {
                    slotGranted = false;
                    socket.emit('stream:release');
                    joined = false;
                    if (res && res.code === 'IP_BANNED') {
                        showBan({ reason: res.reason, expiresAt: res.expiresAt });
                        return;
                    }
                    if (auto && err) {
                        scheduleAutoJoinRetry(clean);
                        return;
                    }
                    const message =
                        (res && res.error) || (err ? 'Сервер не ответил. Попробуйте ещё раз.' : 'Не удалось войти в зал');
                    if (auto) {
                        showLoginOverlay(message);
                    } else {
                        showLoginError(message);
                    }
                    return;
                }
                nickname = res.nickname || clean;
                const repliedEmoji = res.emoji === undefined ? playerEmoji : res.emoji;
                playerEmoji = KNOWN_EMOJIS.has(repliedEmoji) ? repliedEmoji : '';
                localStorage.setItem('sync_cinema_nickname', nickname);
                persistPlayerEmoji();
                updateEmojiButton();
                joined = true;
                hideLoginError();
                hideBan();
                showRoom();
                refreshState();
            });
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

    // --- Плеер: громкость и панель управления ---
    function persistAudioSettings() {
        try {
            localStorage.setItem(PLAYER_VOLUME_KEY, String(playerVolumeValue));
            localStorage.setItem(PLAYER_MUTED_KEY, playerMutedState ? '1' : '0');
        } catch {
            // localStorage may be unavailable
        }
    }

    function effectiveMuted() {
        return playerMutedState || playerVolumeValue <= 0;
    }

    function updateVolumeUi() {
        const muted = effectiveMuted();
        const level = playerVolumeValue >= 0.5 ? 'high' : 'low';
        playerControls.dataset.muted = String(muted);
        playerControls.dataset.volumeLevel = level;
        const sliderValue = Math.round(playerVolumeValue * 100);
        if (Number(volumeSlider.value) !== sliderValue) volumeSlider.value = String(sliderValue);
        const label = muted ? 'Включить звук' : 'Выключить звук';
        volumeBtn.setAttribute('aria-label', label);
        volumeBtn.title = label;
        playerVolume.dataset.disabled = String(!volumeAdjustable);
    }

    function applyAudioSettings() {
        if (volumeAdjustable) {
            try {
                video.volume = playerVolumeValue;
            } catch {
                volumeAdjustable = false;
            }
        }
        video.muted = effectiveMuted();
        updateVolumeUi();
    }

    function configureVolumeSupport() {
        if (isIosDevice()) {
            volumeAdjustable = false;
            volumeSlider.disabled = true;
            volumeSlider.title = 'Громкость регулируется кнопками телефона';
            volumeSlider.setAttribute('aria-label', 'Громкость регулируется кнопками телефона');
        }
        applyAudioSettings();
    }

    function setPlayerVolume(nextVolume, { unmute = true } = {}) {
        playerVolumeValue = Math.min(1, Math.max(0, Number(nextVolume) || 0));
        if (unmute && playerVolumeValue > 0) playerMutedState = false;
        if (playerVolumeValue <= 0) playerMutedState = true;
        applyAudioSettings();
        persistAudioSettings();
    }

    function togglePlayerMute() {
        if (effectiveMuted()) {
            if (playerVolumeValue <= 0) playerVolumeValue = 0.5;
            playerMutedState = false;
        } else {
            playerMutedState = true;
        }
        applyAudioSettings();
        persistAudioSettings();
    }

    function isKeyboardFocusInsideControls() {
        const active = document.activeElement;
        if (!active || !playerControls.contains(active)) return false;
        try {
            return active.matches(':focus-visible');
        } catch {
            return false;
        }
    }

    function shouldAutoHideControls() {
        if (!isPlaybackActive() || localPaused || !desired || !desired.isPlaying || video.paused) return false;
        if (controlsPointerDown) return false;
        if (isKeyboardFocusInsideControls()) return false;
        return true;
    }

    function clearControlsHideTimer() {
        if (controlsHideTimer) {
            clearTimeout(controlsHideTimer);
            controlsHideTimer = null;
        }
    }

    function scheduleControlsHide() {
        clearControlsHideTimer();
        if (!shouldAutoHideControls()) return;
        controlsHideTimer = setTimeout(() => {
            controlsHideTimer = null;
            if (!shouldAutoHideControls()) return;
            videoWrap.classList.remove('controls-visible');
        }, PLAYER_CONTROLS_HIDE_MS);
    }

    function updatePlayerControls() {
        const active = isPlaybackActive();
        playerControls.classList.toggle('hidden', !active);
        if (!active) {
            videoWrap.classList.remove('controls-visible');
            clearControlsHideTimer();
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
        clearControlsHideTimer();
        if (autoHide) scheduleControlsHide();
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
        if (!slotGranted || localPaused || !desired || !desired.active || !desired.isPlaying) return;
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') {
            promise.catch(() => {
                if (!localPaused && desired && desired.active && desired.isPlaying) showGate();
            });
        }
    }

    function syncNow(force = false) {
        if (!slotGranted) return;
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

    function isSafeLink(value) {
        try {
            const url = new URL(String(value || ''));
            return url.protocol === 'http:' || url.protocol === 'https:';
        } catch {
            return false;
        }
    }

    function renderAdPill(ad, visible) {
        if (!adPill) return;
        adPill.textContent = '';
        if (!visible || !ad) {
            adPill.classList.add('hidden');
            return;
        }
        const emoji = String(ad.emoji || '').trim();
        const nick = String(ad.nickname || '').trim();
        const link = String(ad.linkUrl || '').trim();
        if (!emoji && !nick && !link) {
            adPill.classList.add('hidden');
            return;
        }
        const clickable = Boolean(link && isSafeLink(link));
        const node = document.createElement(clickable ? 'a' : 'div');
        node.className = 'ad-pill-inner';
        if (clickable) {
            node.href = link;
            node.target = '_blank';
            node.rel = 'noopener noreferrer';
            node.setAttribute('aria-label', `${emoji} ${nick} — открыть ссылку в новом окне`.trim());
        }
        node.addEventListener('click', (e) => e.stopPropagation());
        node.addEventListener('pointerdown', (e) => e.stopPropagation());
        if (emoji) {
            const emojiNode = document.createElement('span');
            emojiNode.className = 'ad-pill-emoji';
            emojiNode.textContent = emoji;
            node.appendChild(emojiNode);
        }
        if (nick) {
            const nickNode = document.createElement('span');
            nickNode.className = 'ad-pill-nick';
            nickNode.textContent = nick;
            node.appendChild(nickNode);
        }
        if (clickable) {
            const linkNode = document.createElement('span');
            linkNode.className = 'ad-pill-link';
            linkNode.textContent = 'Открыть';
            node.appendChild(linkNode);
        }
        adPill.appendChild(node);
        adPill.classList.remove('hidden');
    }

    function applyPlayback(state, { immediate = true } = {}) {
        desired = state;
        if (!state || !state.active) {
            resetLocalPause();
            currentMediaId = null;
            hideGate();
            showLoading(false);
            renderAdPill(null, false);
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
        const isAd = state.phase === 'ad';
        const isIntro = state.phase === 'intro';
        videoIdle.classList.add('hidden');
        videoWrap.classList.add('is-active');
        renderAdPill(isAd ? state.ad : null, isAd);
        nowTitle.textContent = isAd ? 'Реклама' : isIntro ? 'Вступление' : media.title || 'Фильм';
        const metaParts = [];
        if (isAd || isIntro) metaParts.push(`Скоро: ${media.title || 'фильм'}`);
        else if (media.genre) metaParts.push(media.genre);
        if (state.durationSec) metaParts.push(formatDuration(state.durationSec));
        metaParts.push(settings.hallName);
        nowMeta.textContent = metaParts.join(' · ');
        nowStatus.textContent = isAd
            ? state.isPlaying
                ? 'Реклама'
                : 'Пауза'
            : isIntro
              ? state.isPlaying
                  ? 'Вступление'
                  : 'Пауза'
              : state.isPlaying
                ? 'Идёт показ'
                : 'Пауза';
        nowStatus.className = `badge ${state.isPlaying ? 'badge-live' : 'badge-paused'}`;

        const sameMedia = currentMediaId !== null && currentMediaId === state.mediaId;
        if (media.streamUrl && media.streamUrl !== currentStreamUrl) {
            if (!sameMedia) resetLocalPause();
            currentStreamUrl = media.streamUrl;
            currentMediaId = state.mediaId;
            hideGate();
            video.pause();
            video.poster = assetUrl(media.posterUrl) || '';
            video.src = assetUrl(media.streamUrl);
            video.load();
            showLoading(true);
        } else {
            currentMediaId = state.mediaId;
            if (media.posterUrl && video.poster !== assetUrl(media.posterUrl) && video.readyState < 1) {
                video.poster = assetUrl(media.posterUrl);
            }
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
            lastPlayback = data.playback || null;
            if (slotGranted) applyPlayback(lastPlayback);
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
    video.addEventListener('loadedmetadata', () => {
        applyAudioSettings();
        syncNow(true);
    });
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
        if (slotGranted && desired && desired.active && desired.isPlaying && !video.ended && !gateVisible) {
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
    fullscreenBtn.addEventListener('click', () => {
        toggleFullscreen();
        showPlayerControls();
    });

    volumeBtn.addEventListener('click', () => {
        togglePlayerMute();
        showPlayerControls();
    });
    volumeSlider.addEventListener('input', () => {
        setPlayerVolume(Number(volumeSlider.value) / 100);
        showPlayerControls();
    });
    volumeSlider.addEventListener('change', () => showPlayerControls());

    videoWrap.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        showPlayerControls();
    });
    videoWrap.addEventListener('pointerdown', (e) => {
        if (playerControls.contains(e.target)) controlsPointerDown = true;
        showPlayerControls();
    });
    const finishControlsPointer = () => {
        if (!controlsPointerDown) return;
        controlsPointerDown = false;
        const active = document.activeElement;
        if (active && playerControls.contains(active) && typeof active.blur === 'function') {
            active.blur();
        }
        scheduleControlsHide();
    };
    window.addEventListener('pointerup', finishControlsPointer);
    window.addEventListener('pointercancel', finishControlsPointer);
    playerControls.addEventListener('pointerdown', () => {
        controlsPointerDown = true;
        showPlayerControls();
    });
    playerControls.addEventListener('focusin', (e) => {
        if (e.target && typeof e.target.matches === 'function' && e.target.matches(':focus-visible')) {
            showPlayerControls({ autoHide: false });
        }
    });
    playerControls.addEventListener('focusout', () => {
        setTimeout(() => showPlayerControls(), 0);
    });
    videoWrap.addEventListener('mouseenter', () => showPlayerControls());

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', scheduleViewportSync);
        window.visualViewport.addEventListener('scroll', scheduleViewportSync);
    }
    window.addEventListener('resize', scheduleViewportSync);
    window.addEventListener('orientationchange', () => {
        setTimeout(() => syncViewport({ forceBase: true }), 350);
    });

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
        if (isChatNearBottom()) scrollChatToBottom();
        scheduleViewportSync();
        setTimeout(scheduleViewportSync, 320);
    });
    chatInput.addEventListener('blur', () => {
        scheduleViewportSync();
        setTimeout(scheduleViewportSync, 320);
    });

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
        slotGranted = false;
        entryInProgress = false;
        if (!video.paused) {
            try {
                video.pause();
            } catch {
                // ignore
            }
        }
        hideGate();
        showLoading(false);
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
        lastPlayback = state || null;
        if (slotGranted) applyPlayback(lastPlayback);
    });

    socket.on('stream:revoked', (payload) => {
        redirectToQueue(payload && payload.reason);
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
        syncViewport({ forceBase: true });
        updateEmojiButton();
        if (!EMOJI_CATALOG.length) emojiPickerBtn.disabled = true;
        configureVolumeSupport();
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
            lastPlayback = data.playback || null;
            if (slotGranted) applyPlayback(lastPlayback);
            renderChatMessages(data.chat ? data.chat.messages : [], Boolean(data.chat && data.chat.hasMore));
            setChatStatus(Boolean(data.chat && data.chat.enabled), Number(data.chat && data.chat.slowModeSec) || 0);
            if (!hasSavedNickname || slotGranted) roomLoading.classList.add('hidden');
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
