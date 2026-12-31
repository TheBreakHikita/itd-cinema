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
    const nickChangeEmoji = $('#nick-change-emoji');
    const banOverlay = $('#ban-overlay');
    const banReason = $('#ban-reason');
    const banUntil = $('#ban-until');
    const banRefreshBtn = $('#ban-refresh-btn');
    const cinemaRoom = $('#cinema-room');
    const connBanner = $('#conn-banner');
    const roomLoading = $('#room-loading');
    const video = $('#video-player');
    const videoStandby = $('#video-player-standby');
    const videoWrap = $('#video-wrap');
    const externalPlayer = $('#external-player');
    const externalFrame = $('#external-frame');
    const adPill = $('#ad-pill');
    const videoIdle = $('#video-idle');
    const idleDefault = $('#idle-default');
    const countdownCard = $('#countdown-card');
    const countdownPoster = $('#countdown-poster');
    const countdownPosterPlaceholder = $('#countdown-poster-placeholder');
    const countdownTitle = $('#countdown-title');
    const countdownWhen = $('#countdown-when');
    const countdownWhenMain = $('#countdown-when-main');
    const countdownZone = $('#countdown-zone');
    const countdownRemaining = $('#countdown-remaining');
    const autoplayGate = $('#autoplay-gate');
    const videoLoading = $('#video-loading');
    const playerControls = $('#player-controls');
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
    const chatSoundBtn = $('#chat-sound-btn');
    const chatSoundLabel = $('#chat-sound-label');
    const chatForm = $('#chat-form');
    const chatInput = $('#chat-input');
    const sendBtn = $('#send-btn');
    const chatError = $('#chat-error');
    const chatPanelStatus = $('#chat-panel-status');
    const chatRestriction = $('#chat-restriction');
    const onlineCount = $('#online-count');

    const CHAT_PAGE_SIZE = 50;
    const CHAT_SOUND_KEY = 'itd_chat_sound_enabled';
    const CHAT_SOUND_URL = assetUrl('/sounds/samsung-cosmic-radio.mp3');
    const PLAYER_VOLUME_KEY = 'itd_player_volume';
    const PLAYER_MUTED_KEY = 'itd_player_muted';
    const PLAYER_CONTROLS_HIDE_MS = 3000;
    const EMOJI_KEY = 'sync_cinema_emoji';
    const EMOJI_CATALOG = (window.ITD_EMOJI_DATA && window.ITD_EMOJI_DATA.groups) || [];
    const EMOJI_CHARS_RE =
        /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji_Modifier}|\p{Emoji_Component}|[\u200D\uFE0F\uFE0E\u20E3]|[\u{1F1E6}-\u{1F1FF}]|[\u{E0020}-\u{E007F}])+$/u;
    const EMOJI_HAS_PICTURE_RE = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
    const KEYCAP_RE = /[0-9#*]\uFE0F?\u20E3/u;
    const NICKNAME_RE = /^[\p{Script=Cyrillic}A-Za-z0-9]+$/u;
    const NICKNAME_STRIP_RE = /[^\p{Script=Cyrillic}A-Za-z0-9]/gu;
    const NICKNAME_ERROR = 'Ник может содержать только кириллицу, латиницу и цифры';

    function sanitizeNickname(value) {
        return String(value || '').replace(NICKNAME_STRIP_RE, '').slice(0, 32);
    }

    function isValidNickname(value) {
        const nick = String(value || '').trim();
        return nick.length > 0 && nick.length <= 32 && NICKNAME_RE.test(nick);
    }
    const emojiSegmenter =
        typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
            ? new Intl.Segmenter('ru', { granularity: 'grapheme' })
            : null;

    function isValidEmoji(value) {
        const emoji = String(value || '').trim();
        if (!emoji || emoji.length > 64) return false;
        if (!EMOJI_CHARS_RE.test(emoji)) return false;
        if (!EMOJI_HAS_PICTURE_RE.test(emoji) && !KEYCAP_RE.test(emoji)) return false;
        const count = emojiSegmenter
            ? Array.from(emojiSegmenter.segment(emoji)).length
            : Array.from(emoji).length;
        return count <= 8;
    }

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
        if (isValidEmoji(storedEmoji)) playerEmoji = storedEmoji;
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
    let nextScreening = null;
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
    let activeVideo = video;
    let standbyVideoEl = videoStandby || null;
    let pendingStreamUrl = '';
    let pendingStreamPosterUrl = '';
    let pendingSwapTimer = null;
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
    let chatSoundEnabled = true;
    let chatSoundAudio = null;
    let chatSoundRetryPending = false;
    try {
        chatSoundEnabled = localStorage.getItem(CHAT_SOUND_KEY) !== '0';
    } catch {
        chatSoundEnabled = true;
    }

    let currentEmbedUrl = '';
    let embedMounted = false;
    let pseudoFullscreen = false;
    let controlsHideTimer = null;
    let controlsPointerDown = false;
    let playerVolumeValue = 1;
    let playerMutedState = false;
    let volumeAdjustable = true;
    let viewportBaseHeight = 0;
    let viewportRaf = null;
    let chatCompose = false;
    let chatComposePinned = true;
    let chatComposeBlurTimer = null;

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

    [video, videoStandby].filter(Boolean).forEach((item) => {
        item.controls = false;
        item.disablePictureInPicture = true;
        item.playsInline = true;
    });
    if (videoStandby && typeof videoStandby.setAttribute === 'function') {
        videoStandby.classList.remove('is-current');
        videoStandby.removeAttribute('src');
        videoStandby.muted = true;
    }
    if (video) video.classList.add('is-current');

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

    function updateNickButton() {
        if (!logoutBtn) return;
        const emoji = isValidEmoji(playerEmoji) ? playerEmoji : '';
        logoutBtn.classList.toggle('has-emoji', Boolean(emoji));
        if (nickChangeEmoji) {
            nickChangeEmoji.textContent = emoji;
            nickChangeEmoji.classList.toggle('hidden', !emoji);
        }
        logoutBtn.setAttribute('aria-label', 'Сменить ник');
        logoutBtn.title = 'Сменить ник';
    }

    function selectPlayerEmoji(value) {
        const next = String(value || '').trim();
        playerEmoji = isValidEmoji(next) ? next : '';
        updateEmojiButton();
        updateNickButton();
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
            const customEmoji = String(emojiSearchQuery || '').trim();
            if (!result.length && isValidEmoji(customEmoji)) {
                result.push({ e: customEmoji, l: 'Вставить этот смайлик' });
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
        const value = emojiSearch.value.trim();
        if (isValidEmoji(value)) {
            selectPlayerEmoji(value);
            setEmojiPickerOpen(false);
            nicknameInput.focus();
            return;
        }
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

    // --- Чат: звук уведомлений ---
    function getChatSoundAudio() {
        if (chatSoundAudio) return chatSoundAudio;
        try {
            const audio = new Audio();
            audio.preload = 'auto';
            audio.src = CHAT_SOUND_URL;
            chatSoundAudio = audio;
        } catch {
            chatSoundAudio = null;
        }
        return chatSoundAudio;
    }

    function applyChatSoundUi() {
        if (!chatSoundBtn) return;
        chatSoundBtn.setAttribute('aria-pressed', String(chatSoundEnabled));
        const label = chatSoundEnabled
            ? 'Выключить уведомления чата'
            : 'Включить уведомления чата';
        chatSoundBtn.title = label;
        chatSoundBtn.setAttribute('aria-label', label);
        if (chatSoundLabel) chatSoundLabel.textContent = 'Уведы';
    }

    function stopChatSound() {
        if (!chatSoundAudio) return;
        try {
            chatSoundAudio.pause();
            chatSoundAudio.currentTime = 0;
        } catch {
            // ignore audio errors
        }
    }

    function isOwnChatMessage(message) {
        const author = String((message && message.nickname) || '').trim().toLocaleLowerCase('ru-RU');
        const own = String(nickname || '').trim().toLocaleLowerCase('ru-RU');
        return Boolean(author && own && author === own);
    }

    function playChatNotification() {
        if (!chatSoundEnabled) return;
        const audio = getChatSoundAudio();
        if (!audio) return;
        try {
            audio.pause();
            if (audio.readyState > 0) audio.currentTime = 0;
        } catch {
            // ignore audio reset errors
        }
        try {
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(() => {
                    chatSoundRetryPending = true;
                });
            }
        } catch {
            chatSoundRetryPending = true;
        }
    }

    function retryChatSoundOnGesture(event) {
        if (!chatSoundRetryPending) return;
        if (event && event.target && typeof event.target.closest === 'function' && event.target.closest('#chat-sound-btn')) {
            return;
        }
        chatSoundRetryPending = false;
        if (!chatSoundEnabled) return;
        const audio = getChatSoundAudio();
        if (!audio) return;
        try {
            if (audio.readyState > 0) audio.currentTime = 0;
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(() => {});
        } catch {
            // ignore audio errors
        }
    }

    // --- Чат: история и прокрутка ---
    function isChatNearBottom(threshold = 80) {
        const distance = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight;
        return distance <= threshold;
    }

    function isTouchPrimary() {
        return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    }

    function isFinePointer() {
        return Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
    }

    function isMobilePortraitChat() {
        return (
            isTouchPrimary() &&
            Boolean(window.matchMedia && window.matchMedia('(max-width: 820px) and (orientation: portrait)').matches)
        );
    }

    function scrollChatToBottom() {
        chatMessages.scrollTop = chatMessages.scrollHeight;
        chatNewBtn.classList.add('hidden');
    }

    function scrollChatToBottomAfterLayout() {
        requestAnimationFrame(() => {
            scrollChatToBottom();
            requestAnimationFrame(scrollChatToBottom);
        });
    }

    function setChatCompose(active, { scroll = false } = {}) {
        const next = Boolean(active);
        chatCompose = next;
        document.body.classList.toggle('chat-compose', next);
        chatComposePinned = true;
        if (scroll) scrollChatToBottomAfterLayout();
    }

    function beginChatCompose() {
        if (!isMobilePortraitChat()) return false;
        if (chatComposeBlurTimer) {
            clearTimeout(chatComposeBlurTimer);
            chatComposeBlurTimer = null;
        }
        setChatCompose(true, { scroll: true });
        return true;
    }

    function finishChatComposeIfIdle() {
        if (!chatCompose) return;
        if (!isMobilePortraitChat()) {
            setChatCompose(false);
            return;
        }
        if (document.activeElement === chatInput) return;
        if (document.body.classList.contains('keyboard-open')) return;
        const shouldScroll = chatComposePinned || isChatNearBottom();
        setChatCompose(false, { scroll: shouldScroll });
    }

    // --- Мобильная клавиатура: стабильная высота и только подъём поля ввода ---
    function syncViewport({ forceBase = false } = {}) {
        const vv = window.visualViewport;
        const height = Math.max(1, vv ? vv.height : window.innerHeight);
        const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
        if (forceBase || !viewportBaseHeight) viewportBaseHeight = height;
        const difference = viewportBaseHeight - height;
        const touchPrimary = isTouchPrimary();
        const keyboardOpen = touchPrimary && difference > 100;
        if (!keyboardOpen) viewportBaseHeight = height;
        const keyboardInset = keyboardOpen ? Math.max(0, Math.round(difference)) : 0;
        const wasNearBottom = isChatNearBottom() || (chatCompose && chatComposePinned);
        document.documentElement.style.setProperty('--viewport-h', `${Math.round(viewportBaseHeight)}px`);
        document.documentElement.style.setProperty('--vv-top', `${offsetTop}px`);
        document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`);
        document.body.classList.toggle('keyboard-open', keyboardOpen);
        if (chatCompose && chatComposePinned) {
            scrollChatToBottom();
        } else if (wasNearBottom) {
            scrollChatToBottom();
        }
        finishChatComposeIfIdle();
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
        if (!msg) return false;
        if (chatMessages.querySelector(`[data-message-id="${msg.id}"]`)) return false;
        const wasNearBottom = isChatNearBottom();
        chatMessages.appendChild(buildMessageNode(msg));
        if (chatOldestId === null || Number(msg.id) < chatOldestId) chatOldestId = Number(msg.id);
        updateChatEmptyState();
        if (forceScroll || wasNearBottom || (chatCompose && chatComposePinned)) {
            scrollChatToBottom();
        } else if (incrementUnread) {
            chatNewBtn.classList.remove('hidden');
        }
        return true;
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
        pauseAllVideos();
        unmountExternalPlayer();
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
        updateNickButton();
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
        pauseAllVideos();
        unmountExternalPlayer();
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
        if (!isValidNickname(clean)) {
            showLoginOverlay(NICKNAME_ERROR);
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
                playerEmoji = isValidEmoji(repliedEmoji) ? repliedEmoji : '';
                localStorage.setItem('sync_cinema_nickname', nickname);
                persistPlayerEmoji();
                updateEmojiButton();
                updateNickButton();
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

    function externalOf(state) {
        return state && state.active && state.media && state.media.external && state.media.external.control === 'manual'
            ? state.media.external
            : null;
    }

    function isManualEmbedActive(state = desired) {
        return Boolean(externalOf(state));
    }

    function unmountExternalPlayer() {
        if (!externalPlayer || !externalFrame) return;
        embedMounted = false;
        currentEmbedUrl = '';
        try {
            externalFrame.src = 'about:blank';
        } catch {
            // ignore
        }
        externalPlayer.classList.add('hidden');
        showLoading(false);
    }

    function mountExternalPlayer() {
        const external = externalOf(desired);
        if (!external || !external.playerUrl || !externalFrame || !externalPlayer) return;
        const url = String(external.playerUrl);
        if (embedMounted && currentEmbedUrl === url) {
            hideGate();
            externalPlayer.classList.remove('hidden');
            showLoading(false);
            return;
        }
        currentEmbedUrl = url;
        embedMounted = true;
        externalFrame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
        externalFrame.setAttribute('allow', 'autoplay; encrypted-media');
        externalFrame.setAttribute('referrerpolicy', 'no-referrer');
        externalFrame.setAttribute('tabindex', '-1');
        externalFrame.setAttribute('title', (desired.media && desired.media.title) || 'Видео');
        externalFrame.src = url;
        externalPlayer.classList.remove('hidden');
        hideGate();
        showLoading(true);
    }

    if (externalFrame) {
        externalFrame.addEventListener('load', () => {
            if (!embedMounted || !currentEmbedUrl) return;
            if (externalFrame.src === 'about:blank') return;
            showLoading(false);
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

    function desiredStreamUrl() {
        return desired && desired.active && desired.media && desired.media.streamUrl
            ? assetUrl(desired.media.streamUrl)
            : '';
    }

    function isStaleActiveSource() {
        return Boolean(pendingStreamUrl && activeVideo.dataset.sourceUrl !== pendingStreamUrl);
    }

    function allVideos() {
        return [video, videoStandby].filter(Boolean);
    }

    function pauseAllVideos() {
        for (const item of allVideos()) {
            if (!item.paused) {
                try {
                    item.pause();
                } catch {
                    // ignore
                }
            }
        }
    }

    function clearVideoElement(item) {
        if (!item) return;
        try {
            item.pause();
        } catch {
            // ignore
        }
        item.removeAttribute('src');
        item.removeAttribute('data-source-url');
        item.removeAttribute('data-mode');
        item.poster = '';
        try {
            item.load();
        } catch {
            // ignore
        }
        item.classList.remove('is-current');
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
        const embed = isManualEmbedActive();
        playerControls.dataset.muted = String(muted);
        playerControls.dataset.volumeLevel = level;
        const sliderValue = Math.round(playerVolumeValue * 100);
        if (Number(volumeSlider.value) !== sliderValue) volumeSlider.value = String(sliderValue);
        const label = muted ? 'Включить звук' : 'Выключить звук';
        volumeBtn.setAttribute('aria-label', label);
        volumeBtn.title = label;
        playerVolume.dataset.disabled = String(!volumeAdjustable || embed);
        playerVolume.classList.toggle('hidden', embed);
    }

    function applyAudioSettings() {
        for (const item of allVideos()) {
            if (volumeAdjustable) {
                try {
                    item.volume = playerVolumeValue;
                } catch {
                    volumeAdjustable = false;
                }
            }
            item.muted = item === activeVideo ? effectiveMuted() : true;
        }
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
        if (!isPlaybackActive() || !desired || !desired.isPlaying) return false;
        const embed = isManualEmbedActive();
        if (!embed && !isStaleActiveSource() && activeVideo.paused) return false;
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
            if (isFinePointer()) videoWrap.classList.add('cursor-hidden');
        }, PLAYER_CONTROLS_HIDE_MS);
    }

    function updatePlayerControls() {
        const active = isPlaybackActive();
        const embed = isManualEmbedActive();
        playerControls.classList.toggle('hidden', !active);
        playerControls.dataset.embed = String(embed);
        if (!active) {
            videoWrap.classList.remove('controls-visible');
            videoWrap.classList.remove('cursor-hidden');
            clearControlsHideTimer();
        }
        const paused = !active || !desired || !desired.isPlaying || (!embed && !isStaleActiveSource() && activeVideo.paused);
        if (paused) videoWrap.classList.remove('cursor-hidden');
        playerVolume.classList.toggle('hidden', embed);
    }

    function showPlayerControls({ autoHide = true } = {}) {
        if (!isPlaybackActive()) return;
        playerControls.classList.remove('hidden');
        videoWrap.classList.remove('cursor-hidden');
        videoWrap.classList.add('controls-visible');
        clearControlsHideTimer();
        if (autoHide) scheduleControlsHide();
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
        if (!slotGranted || !desired || !desired.active || !desired.isPlaying || isManualEmbedActive()) return;
        if (isStaleActiveSource()) return;
        const promise = activeVideo.play();
        if (promise && typeof promise.catch === 'function') {
            promise.catch(() => {
                if (desired && desired.active && desired.isPlaying && !isManualEmbedActive()) showGate();
            });
        }
    }

    function syncNow(force = false) {
        if (!slotGranted) return;
        if (!desired || !desired.active) {
            showLoading(false);
            return;
        }
        if (isManualEmbedActive()) {
            showLoading(false);
            updatePlayerControls();
            return;
        }
        if (isStaleActiveSource()) {
            if (desired.isPlaying) showLoading(true);
            updatePlayerControls();
            return;
        }
        if (activeVideo.readyState < 1 || !activeVideo.currentSrc) {
            if (desired.isPlaying) showLoading(true);
            return;
        }
        const target = computeTarget(desired);
        const diff = activeVideo.currentTime - target;

        if (desired.isPlaying) {
            const threshold = force ? 0.5 : 1.0;
            if (Math.abs(diff) > threshold && !activeVideo.seeking) {
                try {
                    activeVideo.currentTime = target;
                } catch {
                    // ignore
                }
            }
            if (activeVideo.paused) tryPlay();
            showLoading(activeVideo.readyState < 3 || activeVideo.seeking);
        } else {
            hideGate();
            if (!activeVideo.paused) activeVideo.pause();
            if (Math.abs(diff) > 0.35 && !activeVideo.seeking) {
                try {
                    activeVideo.currentTime = target;
                } catch {
                    // ignore
                }
            }
            showLoading(activeVideo.readyState < 2);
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

    const COUNTDOWN_WINDOW_MS = 24 * 60 * 60 * 1000;

    function pad2(value) {
        return String(Math.max(0, Math.floor(value))).padStart(2, '0');
    }

    function formatCountdown(remainingMs) {
        const total = Math.max(0, Math.floor(Number(remainingMs) / 1000));
        const hours = Math.floor(total / 3600);
        const minutes = Math.floor((total % 3600) / 60);
        const seconds = total % 60;
        return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
    }

    function timezoneDateKey(ms) {
        const timeZone = settings.timezone || 'Europe/Moscow';
        try {
            return new Intl.DateTimeFormat('sv-SE', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).format(new Date(Number(ms)));
        } catch {
            return new Intl.DateTimeFormat('sv-SE', {
                timeZone: 'UTC',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).format(new Date(Number(ms)));
        }
    }

    function timezoneOffsetLabel(timeZone, targetMs) {
        try {
            const parts = new Intl.DateTimeFormat('ru-RU', {
                timeZone,
                timeZoneName: 'shortOffset'
            }).formatToParts(new Date(targetMs));
            const part = parts.find((item) => item.type === 'timeZoneName');
            const raw = part ? String(part.value || '') : '';
            if (/^GMT$/i.test(raw)) return 'UTC+0';
            const match = raw.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/i);
            if (!match) return '';
            const hours = String(Number(match[2]));
            const minutes = match[3] && match[3] !== '00' ? `:${match[3]}` : '';
            return `UTC${match[1]}${hours}${minutes}`;
        } catch {
            return '';
        }
    }

    function formatTimezoneNote(timeZone, targetMs) {
        const zone = timeZone || 'Europe/Moscow';
        if (zone === 'Europe/Moscow') return 'МСК +3 (московский часовой пояс)';
        const offset = timezoneOffsetLabel(zone, targetMs);
        return offset ? `${offset} (часовой пояс сеанса)` : 'часовой пояс сеанса';
    }

    function formatCountdownWhen(targetMs, nowMs) {
        const timeZone = settings.timezone || 'Europe/Moscow';
        const targetKey = timezoneDateKey(targetMs);
        const todayKey = timezoneDateKey(nowMs);
        const tomorrowKey = timezoneDateKey(nowMs + 24 * 60 * 60 * 1000);
        let dayLabel;
        if (targetKey === todayKey) dayLabel = 'Сегодня';
        else if (targetKey === tomorrowKey) dayLabel = 'Завтра';
        else {
            try {
                dayLabel = new Intl.DateTimeFormat('ru-RU', {
                    timeZone,
                    day: 'numeric',
                    month: 'long'
                }).format(new Date(targetMs));
            } catch {
                dayLabel = new Intl.DateTimeFormat('ru-RU', {
                    timeZone: 'UTC',
                    day: 'numeric',
                    month: 'long'
                }).format(new Date(targetMs));
            }
        }
        let timeLabel;
        try {
            timeLabel = new Intl.DateTimeFormat('ru-RU', {
                timeZone,
                hour: '2-digit',
                minute: '2-digit'
            }).format(new Date(targetMs));
        } catch {
            timeLabel = new Intl.DateTimeFormat('ru-RU', {
                timeZone: 'UTC',
                hour: '2-digit',
                minute: '2-digit'
            }).format(new Date(targetMs));
        }
        return {
            dayLabel,
            timeLabel,
            zoneLabel: formatTimezoneNote(timeZone, targetMs)
        };
    }

    function renderCountdownWhen(targetMs, nowMs) {
        if (!countdownWhen) return;
        const parts = formatCountdownWhen(targetMs, nowMs);
        if (countdownWhenMain) {
            countdownWhenMain.textContent = `${parts.dayLabel} в `;
            const timeNode = document.createElement('span');
            timeNode.className = 'countdown-time';
            timeNode.textContent = parts.timeLabel;
            countdownWhenMain.appendChild(timeNode);
        } else {
            countdownWhen.textContent = `${parts.dayLabel} в ${parts.timeLabel}`;
        }
        if (countdownZone) {
            countdownZone.textContent = parts.zoneLabel;
            countdownZone.classList.toggle('hidden', !parts.zoneLabel);
        }
    }

    function setCountdownWhenStatus(text) {
        if (!countdownWhen) return;
        if (countdownWhenMain) {
            countdownWhenMain.textContent = text;
        } else {
            countdownWhen.textContent = text;
        }
        if (countdownZone) {
            countdownZone.textContent = '';
            countdownZone.classList.add('hidden');
        }
    }

    function updateCountdownUi() {
        if (!countdownCard || !videoIdle) return;
        const active = isPlaybackActive();
        const next = nextScreening;
        const now = clock.now();
        const startsAt = next ? Number(next.startsAt) : NaN;
        const remaining = Number.isFinite(startsAt) ? startsAt - now : null;
        const show = Boolean(
            !active &&
                next &&
                remaining !== null &&
                remaining <= COUNTDOWN_WINDOW_MS &&
                remaining >= -12 * 60 * 60 * 1000
        );
        if (idleDefault) idleDefault.classList.toggle('hidden', show);
        countdownCard.classList.toggle('hidden', !show);
        if (!show) return;
        if (countdownTitle) countdownTitle.textContent = next.title || 'Сеанс';
        if (countdownWhen) {
            if (remaining <= 0) {
                setCountdownWhenStatus(next.autoStart ? 'Начинаем показ…' : 'Ожидайте начало сеанса');
            } else {
                renderCountdownWhen(startsAt, now);
            }
        }
        if (countdownRemaining) countdownRemaining.textContent = `До начала: ${formatCountdown(remaining)}`;
        if (next.posterUrl && countdownPoster) {
            const source = assetUrl(next.posterUrl);
            if (countdownPoster.getAttribute('src') !== source) countdownPoster.src = source;
            countdownPoster.classList.remove('hidden');
            if (countdownPosterPlaceholder) countdownPosterPlaceholder.classList.add('hidden');
        } else if (countdownPoster) {
            countdownPoster.removeAttribute('src');
            countdownPoster.classList.add('hidden');
            if (countdownPosterPlaceholder) countdownPosterPlaceholder.classList.remove('hidden');
        }
    }

    async function refreshNextScreening() {
        try {
            const data = await api('/api/public/next-screening');
            nextScreening = data && data.nextScreening ? data.nextScreening : null;
            updateCountdownUi();
        } catch {
            // сетевые ошибки не мешают показу
        }
    }

    function swapVideoElements() {
        const old = activeVideo;
        activeVideo = standbyVideoEl;
        standbyVideoEl = old;
        if (activeVideo) activeVideo.classList.add('is-current');
        if (standbyVideoEl) standbyVideoEl.classList.remove('is-current');
    }

    function loadIntoStandby(url, posterUrl, mode) {
        if (!standbyVideoEl) return false;
        standbyVideoEl.dataset.sourceUrl = url;
        standbyVideoEl.dataset.mode = mode;
        standbyVideoEl.poster = posterUrl || '';
        standbyVideoEl.muted = true;
        try {
            standbyVideoEl.src = url;
            standbyVideoEl.load();
        } catch {
            return false;
        }
        return true;
    }

    function preloadNextSource(next) {
        if (!standbyVideoEl || !next || !next.streamUrl || pendingStreamUrl) return;
        const nextUrl = assetUrl(next.streamUrl);
        if (!nextUrl) return;
        if (nextUrl === desiredStreamUrl() || nextUrl === currentStreamUrl) return;
        if (standbyVideoEl.dataset.sourceUrl === nextUrl) return;
        if (standbyVideoEl.dataset.mode === 'pending') return;
        loadIntoStandby(nextUrl, assetUrl(next.posterUrl) || '', 'preload');
    }

    function commitStandbySwap(expectedUrl) {
        if (!standbyVideoEl || !desired || !desired.active) return;
        const url = expectedUrl || pendingStreamUrl;
        if (!url || standbyVideoEl.dataset.sourceUrl !== url) return;
        if (standbyVideoEl.readyState < 2) return;
        const target = computeTarget(desired);
        try {
            if (Math.abs(standbyVideoEl.currentTime - target) > 0.35) {
                standbyVideoEl.currentTime = target;
            }
        } catch {
            // ignore
        }
        standbyVideoEl.dataset.mode = 'active';
        const oldActive = activeVideo;
        swapVideoElements();
        applyAudioSettings();
        videoWrap.style.backgroundImage = '';
        pendingStreamUrl = '';
        pendingStreamPosterUrl = '';
        currentStreamUrl = url;
        currentMediaId = desired.mediaId;
        showLoading(false);
        if (desired.isPlaying) {
            hideGate();
            const promise = activeVideo.play();
            if (promise && typeof promise.catch === 'function') {
                promise.catch(() => {
                    if (desired && desired.active && desired.isPlaying) showGate();
                });
            }
        } else {
            hideGate();
            try {
                activeVideo.pause();
            } catch {
                // ignore
            }
        }
        updatePlayerControls();
        clearTimeout(pendingSwapTimer);
        pendingSwapTimer = setTimeout(() => {
            pendingSwapTimer = null;
            if (oldActive && oldActive !== activeVideo) {
                try {
                    oldActive.pause();
                } catch {
                    // ignore
                }
                oldActive.removeAttribute('src');
                oldActive.removeAttribute('data-source-url');
                oldActive.removeAttribute('data-mode');
                oldActive.poster = '';
                try {
                    oldActive.load();
                } catch {
                    // ignore
                }
            }
            if (desired && desired.active && desired.next) preloadNextSource(desired.next);
        }, 180);
    }

    function prepareStream(url, posterUrl) {
        if (!standbyVideoEl) {
            pendingStreamUrl = '';
            currentStreamUrl = url;
            currentMediaId = desired ? desired.mediaId : null;
            activeVideo.dataset.sourceUrl = url;
            activeVideo.dataset.mode = 'active';
            activeVideo.poster = posterUrl || '';
            activeVideo.src = url;
            try {
                activeVideo.load();
            } catch {
                // ignore
            }
            showLoading(true);
            return;
        }
        if (pendingStreamUrl === url) {
            if (standbyVideoEl.dataset.sourceUrl === url && standbyVideoEl.readyState >= 2) {
                commitStandbySwap(url);
            } else {
                standbyVideoEl.dataset.mode = 'pending';
                standbyVideoEl.muted = true;
                showLoading(true);
            }
            return;
        }
        pendingStreamUrl = url;
        pendingStreamPosterUrl = posterUrl || '';
        if (standbyVideoEl.dataset.sourceUrl === url) {
            standbyVideoEl.dataset.mode = 'pending';
            standbyVideoEl.muted = true;
            if (standbyVideoEl.readyState >= 2) {
                commitStandbySwap(url);
            } else {
                showLoading(true);
            }
            return;
        }
        if (!activeVideo.dataset.sourceUrl || activeVideo.readyState < 1) {
            videoWrap.style.backgroundImage = posterUrl ? `url("${posterUrl.replace(/"/g, '\\"')}")` : '';
            videoWrap.style.backgroundSize = 'contain';
            videoWrap.style.backgroundPosition = 'center';
            videoWrap.style.backgroundRepeat = 'no-repeat';
        }
        loadIntoStandby(url, posterUrl, 'pending');
        showLoading(true);
    }

    function resetPlaybackVideos() {
        clearTimeout(pendingSwapTimer);
        pendingSwapTimer = null;
        pendingStreamUrl = '';
        pendingStreamPosterUrl = '';
        currentStreamUrl = '';
        currentMediaId = null;
        videoWrap.style.backgroundImage = '';
        for (const item of allVideos()) clearVideoElement(item);
        activeVideo = video;
        standbyVideoEl = videoStandby || null;
        if (activeVideo) activeVideo.classList.add('is-current');
        if (standbyVideoEl) {
            standbyVideoEl.classList.remove('is-current');
            standbyVideoEl.muted = true;
        }
    }

    function applyPlayback(state, { immediate = true } = {}) {
        desired = state;
        if (!state || !state.active) {
            hideGate();
            showLoading(false);
            renderAdPill(null, false);
            videoWrap.classList.remove('is-active');
            videoWrap.classList.remove('has-external');
            unmountExternalPlayer();
            resetPlaybackVideos();
            if (isFullscreenActive()) exitFullscreen();
            videoIdle.classList.remove('hidden');
            nowTitle.textContent = 'Показ не идёт';
            nowMeta.textContent = `${settings.hallName} · совместный просмотр`;
            nowStatus.textContent = 'Свободно';
            nowStatus.className = 'badge badge-idle';
            updatePlayerControls();
            updateCountdownUi();
            refreshNextScreening();
            return;
        }

        const media = state.media || {};
        const isAd = state.phase === 'ad';
        const isIntro = state.phase === 'intro';
        const external = externalOf(state);
        videoIdle.classList.add('hidden');
        videoWrap.classList.add('is-active');
        renderAdPill(isAd ? state.ad : null, isAd);
        nowTitle.textContent = isAd ? 'Реклама' : isIntro ? 'Вступление' : media.title || 'Фильм';
        const metaParts = [];
        if (isAd || isIntro) metaParts.push(`Скоро: ${media.title || 'фильм'}`);
        else if (media.genre) metaParts.push(media.genre);
        if (external) metaParts.push('внешний плеер');
        else if (state.durationSec) metaParts.push(formatDuration(state.durationSec));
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

        if (external) {
            if (embedMounted && currentEmbedUrl !== external.playerUrl) {
                unmountExternalPlayer();
                resetPlaybackVideos();
            } else if (!embedMounted && (currentStreamUrl || pendingStreamUrl)) {
                resetPlaybackVideos();
            }
            videoWrap.classList.add('has-external');
            currentMediaId = state.mediaId;
            if (!embedMounted) {
                videoWrap.style.backgroundImage = media.posterUrl
                    ? `url("${assetUrl(media.posterUrl).replace(/"/g, '\\"')}")`
                    : '';
                videoWrap.style.backgroundSize = 'contain';
                videoWrap.style.backgroundPosition = 'center';
                videoWrap.style.backgroundRepeat = 'no-repeat';
                if (state.isPlaying) showGate();
                else hideGate();
            } else {
                hideGate();
            }
            updatePlayerControls();
            showPlayerControls();
            updateCountdownUi();
            return;
        }

        if (embedMounted || currentEmbedUrl || videoWrap.classList.contains('has-external')) {
            unmountExternalPlayer();
            videoWrap.classList.remove('has-external');
            resetPlaybackVideos();
        }

        const sameMedia = currentMediaId !== null && currentMediaId === state.mediaId;
        const resolvedUrl = media.streamUrl ? assetUrl(media.streamUrl) : '';
        if (resolvedUrl && resolvedUrl !== currentStreamUrl) {
            hideGate();
            prepareStream(resolvedUrl, assetUrl(media.posterUrl) || '');
        } else if (resolvedUrl) {
            currentMediaId = state.mediaId;
            if (media.posterUrl && activeVideo.poster !== assetUrl(media.posterUrl) && activeVideo.readyState < 1) {
                activeVideo.poster = assetUrl(media.posterUrl);
            }
            if (state.next) preloadNextSource(state.next);
        }
        if (!state.isPlaying) hideGate();
        updatePlayerControls();
        showPlayerControls();
        updateCountdownUi();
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
            nextScreening = data.nextScreening || null;
            if (slotGranted) applyPlayback(lastPlayback);
            else updateCountdownUi();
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
    function bindVideoEvents(item) {
        if (!item) return;
        const handleReady = () => {
            applyAudioSettings();
            if (item === standbyVideoEl) {
                const url = item.dataset.sourceUrl;
                if (url && url === pendingStreamUrl && desired && desired.active && desiredStreamUrl() === url) {
                    commitStandbySwap(url);
                }
                return;
            }
            if (item === activeVideo) syncNow(true);
        };
        item.addEventListener('loadedmetadata', handleReady);
        item.addEventListener('loadeddata', handleReady);
        item.addEventListener('canplay', () => {
            if (item === standbyVideoEl) {
                handleReady();
                return;
            }
            if (item !== activeVideo) return;
            showLoading(false);
            syncNow(false);
        });
        item.addEventListener('playing', () => {
            if (item !== activeVideo) return;
            hideGate();
            showLoading(false);
            updatePlayerControls();
            showPlayerControls();
        });
        item.addEventListener('play', () => {
            if (item !== activeVideo) return;
            updatePlayerControls();
            showPlayerControls();
        });
        item.addEventListener('waiting', () => {
            if (item !== activeVideo) return;
            if (desired && desired.active && desired.isPlaying) showLoading(true);
        });
        item.addEventListener('seeked', () => {
            if (item === activeVideo) syncNow(false);
        });
        item.addEventListener('pause', () => {
            if (item !== activeVideo) return;
            updatePlayerControls();
            if (isStaleActiveSource()) return;
            if (slotGranted && desired && desired.active && desired.isPlaying && !item.ended && !gateVisible) {
                setTimeout(() => {
                    if (desired && desired.active && desired.isPlaying && activeVideo.paused) tryPlay();
                }, 250);
            }
        });
        item.addEventListener('error', () => {
            if (item === standbyVideoEl) {
                if (item.dataset.mode === 'preload') {
                    item.removeAttribute('data-source-url');
                    item.removeAttribute('data-mode');
                    item.removeAttribute('src');
                    return;
                }
                if (pendingStreamUrl && desired && desired.active) {
                    pendingStreamUrl = '';
                    showLoading(false);
                    hideGate();
                    showToast('Не удалось загрузить видео. Попробуйте обновить страницу.', 'error');
                }
                return;
            }
            if (item === activeVideo && desired && desired.active) {
                showLoading(false);
                hideGate();
                showToast('Не удалось загрузить видео. Попробуйте обновить страницу.', 'error');
            }
        });
    }

    allVideos().forEach(bindVideoEvents);

    autoplayGate.addEventListener('click', () => {
        if (isManualEmbedActive()) {
            mountExternalPlayer();
            updatePlayerControls();
            showPlayerControls();
            return;
        }
        hideGate();
        tryPlay();
        setTimeout(() => syncNow(true), 150);
    });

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
    videoWrap.addEventListener('pointerleave', () => videoWrap.classList.remove('cursor-hidden'));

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

    function handleNicknameInput() {
        const raw = nicknameInput.value;
        const clean = sanitizeNickname(raw);
        if (raw !== clean) {
            const caret = typeof nicknameInput.selectionStart === 'number' ? nicknameInput.selectionStart : raw.length;
            const nextCaret = sanitizeNickname(raw.slice(0, caret)).length;
            nicknameInput.value = clean;
            try {
                nicknameInput.setSelectionRange(nextCaret, nextCaret);
            } catch {
                // ignore older browsers
            }
        }
        hideLoginError();
    }

    nicknameInput.addEventListener('input', handleNicknameInput);
    banRefreshBtn.addEventListener('click', () => location.reload());

    // --- Чат ---
    applyChatSoundUi();
    chatSoundBtn.addEventListener('click', () => {
        chatSoundEnabled = !chatSoundEnabled;
        chatSoundRetryPending = false;
        try {
            localStorage.setItem(CHAT_SOUND_KEY, chatSoundEnabled ? '1' : '0');
        } catch {
            // localStorage may be unavailable
        }
        applyChatSoundUi();
        if (chatSoundEnabled) getChatSoundAudio();
        else stopChatSound();
    });

    document.addEventListener('pointerdown', retryChatSoundOnGesture, { passive: true });
    document.addEventListener('keydown', retryChatSoundOnGesture);

    chatNewBtn.addEventListener('click', scrollChatToBottom);

    chatMessages.addEventListener('scroll', () => {
        const nearBottom = isChatNearBottom();
        if (nearBottom) chatNewBtn.classList.add('hidden');
        if (chatCompose) chatComposePinned = nearBottom;
        if (chatMessages.scrollTop <= 80) loadOlderMessages();
    });

    chatInput.addEventListener('pointerdown', () => {
        if (!isMobilePortraitChat()) return;
        chatComposePinned = true;
        if (chatCompose) scrollChatToBottomAfterLayout();
    });

    chatInput.addEventListener('focus', () => {
        const composed = beginChatCompose();
        if (!composed && isChatNearBottom()) scrollChatToBottom();
        scheduleViewportSync();
        setTimeout(scheduleViewportSync, 320);
    });
    chatInput.addEventListener('blur', () => {
        scheduleViewportSync();
        setTimeout(scheduleViewportSync, 320);
        if (!chatCompose) return;
        if (chatComposeBlurTimer) clearTimeout(chatComposeBlurTimer);
        chatComposeBlurTimer = setTimeout(() => {
            chatComposeBlurTimer = null;
            finishChatComposeIfIdle();
        }, 450);
    });

    function keepChatInputFocusOnSend(e) {
        if (!isTouchPrimary()) return;
        if (e.type === 'pointerdown' && e.pointerType && e.pointerType !== 'touch' && e.pointerType !== 'pen') {
            return;
        }
        e.preventDefault();
    }
    sendBtn.addEventListener('pointerdown', keepChatInputFocusOnSend);
    sendBtn.addEventListener('mousedown', keepChatInputFocusOnSend);

    chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const submittedValue = chatInput.value;
        const text = submittedValue.trim();
        if (!text) return;
        if (!socket.connected) {
            showChatError('Нет соединения с сервером');
            return;
        }
        const touchDevice = isTouchPrimary();
        if (touchDevice) chatInput.blur();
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
            if (chatInput.value === submittedValue) chatInput.value = '';
            if (!touchDevice) chatInput.focus();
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
        pauseAllVideos();
        unmountExternalPlayer();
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
        updateCountdownUi();
    });

    socket.on('schedule:changed', () => {
        refreshNextScreening();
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
        const added = addMessageToChat(message, { incrementUnread: true });
        if (!added || !chatSoundEnabled || !joined || banActive) return;
        if (isOwnChatMessage(message)) return;
        playChatNotification();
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

    setInterval(() => updateCountdownUi(), 1000);

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            updateCountdownUi();
            refreshNextScreening();
            syncNow(true);
            if (socket.connected) clock.sync().then(() => syncNow(true));
        }
    });

    // --- Старт ---
    (async function init() {
        syncViewport({ forceBase: true });
        updateEmojiButton();
        updateNickButton();
        if (!EMOJI_CATALOG.length) emojiPickerBtn.disabled = true;
        configureVolumeSupport();
        videoWrap.classList.remove('is-active');
        const hasSavedNickname = Boolean(nickname);
        if (hasSavedNickname) {
            nicknameInput.value = sanitizeNickname(nickname);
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
            nextScreening = data.nextScreening || null;
            if (slotGranted) applyPlayback(lastPlayback);
            else updateCountdownUi();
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
