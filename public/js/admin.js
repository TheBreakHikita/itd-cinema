(function () {
    'use strict';

    const {
        $,
        $$,
        api,
        apiUrl,
        assetUrl,
        socketIo,
        setAdminToken,
        getAdminToken,
        showToast,
        formatDuration,
        formatBytes,
        formatDateTime,
        formatDateKey,
        formatRestrictionUntil,
        toLocalInput,
        createClock,
        statusLabel
    } = window.ITD;

    const TIMELINE = window.ITD_TIMELINE;

    // --- DOM ---
    const adminLogin = $('#admin-login');
    const adminLoginForm = $('#admin-login-form');
    const adminUsername = $('#admin-username');
    const adminPassword = $('#admin-password');
    const adminLoginError = $('#admin-login-error');
    const adminLoginBtn = $('#admin-login-btn');
    const adminApp = $('#admin-app');
    const logoutBtn = $('#logout-btn');
    const connBanner = $('#conn-banner');
    const tabButtons = $$('.tab-btn');
    const tabPanels = $$('.tab-panel');

    const liveStateBadge = $('#live-state-badge');
    const liveIdle = $('#live-idle');
    const liveActive = $('#live-active');
    const liveTitle = $('#live-title');
    const liveMeta = $('#live-meta');
    const liveCurrent = $('#live-current');
    const liveDuration = $('#live-duration');
    const liveManualNote = $('#live-manual-note');
    const liveSeekLine = $('#live-seek-line');
    const seekRange = $('#seek-range');
    const btnPause = $('#btn-pause');
    const btnResume = $('#btn-resume');
    const btnRestart = $('#btn-restart');
    const btnEnd = $('#btn-end');
    const liveStartForm = $('#live-start-form');
    const liveMediaSelect = $('#live-media-select');
    const usersList = $('#users-list');
    const usersCount = $('#users-count');
    const visitorsList = $('#visitors-list');
    const visitorsCount = $('#visitors-count');
    const visitorsSearch = $('#visitors-search');
    const visitorsMoreBtn = $('#visitors-more-btn');
    const visitorsClearBtn = $('#visitors-clear-btn');
    const restrictionsList = $('#restrictions-list');
    const restrictionsCount = $('#restrictions-count');
    const manualIp = $('#manual-ip');
    const manualMuteBtn = $('#manual-mute-btn');
    const manualBanBtn = $('#manual-ban-btn');

    const uploadForm = $('#upload-form');
    const uploadFile = $('#upload-file');
    const uploadTitle = $('#upload-title');
    const uploadGenre = $('#upload-genre');
    const uploadDescription = $('#upload-description');
    const uploadRemotePriority = $('#upload-remote-priority');
    const uploadBtn = $('#upload-btn');
    const uploadProgress = $('#upload-progress');
    const uploadBar = $('#upload-bar');
    const uploadProgressText = $('#upload-progress-text');
    const uploadCancelBtn = $('#upload-cancel-btn');
    const youtubeForm = $('#youtube-form');
    const ytUrl = $('#yt-url');
    const ytTitle = $('#yt-title');
    const ytGenre = $('#yt-genre');
    const ytDescription = $('#yt-description');
    const youtubeBtn = $('#youtube-btn');
    const mediaList = $('#media-list');
    const mediaCount = $('#media-count');

    const storageStatus = $('#storage-status');
    const storageInfo = $('#storage-info');
    const storageBarFill = $('#storage-bar-fill');
    const storageHint = $('#storage-hint');

    const introForm = $('#intro-upload-form');
    const introFile = $('#intro-file');
    const introTitle = $('#intro-title');
    const introRemotePriority = $('#intro-remote-priority');
    const introBtn = $('#intro-upload-btn');
    const introProgress = $('#intro-progress');
    const introBar = $('#intro-bar');
    const introProgressText = $('#intro-progress-text');
    const introCancelBtn = $('#intro-cancel-btn');
    const introList = $('#intro-list');
    const introSelectedLabel = $('#intro-selected-label');
    const introClearBtn = $('#intro-clear-btn');
    const introShuffle = $('#intro-shuffle');
    const introOnceDay = $('#intro-once-day');

    const adForm = $('#ad-upload-form');
    const adFile = $('#ad-file');
    const adTitle = $('#ad-title');
    const adEmoji = $('#ad-emoji');
    const adNickname = $('#ad-nickname');
    const adLink = $('#ad-link');
    const adRemotePriority = $('#ad-remote-priority');
    const adBtn = $('#ad-upload-btn');
    const adProgress = $('#ad-progress');
    const adBar = $('#ad-bar');
    const adProgressText = $('#ad-progress-text');
    const adCancelBtn = $('#ad-cancel-btn');
    const adsList = $('#ads-list');
    const adsSelectedLabel = $('#ads-selected-label');
    const adShuffle = $('#ad-shuffle');
    const adOnceDay = $('#ad-once-day');
    const adEditModal = $('#ad-edit-modal');
    const adEditForm = $('#ad-edit-form');
    const adEditId = $('#ad-edit-id');
    const adEditTarget = $('#ad-edit-target');
    const adEditEmoji = $('#ad-edit-emoji');
    const adEditNickname = $('#ad-edit-nickname');
    const adEditLink = $('#ad-edit-link');
    const adEditEnabled = $('#ad-edit-enabled');
    const adEditModalClose = $('#ad-edit-modal-close');
    const adEditCancel = $('#ad-edit-cancel');

    const editModal = $('#edit-modal');
    const editForm = $('#edit-form');
    const editId = $('#edit-id');
    const editTitle = $('#edit-title');
    const editGenre = $('#edit-genre');
    const editDescription = $('#edit-description');

    const restrictionModal = $('#restriction-modal');
    const restrictionForm = $('#restriction-form');
    const restrictionModalTitle = $('#restriction-modal-title');
    const restrictionIp = $('#restriction-ip');
    const restrictionKind = $('#restriction-kind');
    const restrictionTarget = $('#restriction-target');
    const restrictionReason = $('#restriction-reason');
    const restrictionDuration = $('#restriction-duration');
    const restrictionCustom = $('#restriction-custom');
    const restrictionCustomValue = $('#restriction-custom-value');
    const restrictionCustomUnit = $('#restriction-custom-unit');
    const restrictionWarning = $('#restriction-warning');
    const restrictionSubmit = $('#restriction-submit');
    const restrictionModalClose = $('#restriction-modal-close');
    const restrictionCancel = $('#restriction-cancel');

    const screeningForm = $('#screening-form');
    const screeningFormTitle = $('#screening-form-title');
    const screeningTzHint = $('#screening-tz-hint');
    const screeningId = $('#screening-id');
    const screeningMedia = $('#screening-media');
    const screeningStarts = $('#screening-starts');
    const screeningTitleOverride = $('#screening-title-override');
    const screeningGenreOverride = $('#screening-genre-override');
    const screeningDescriptionOverride = $('#screening-description-override');
    const screeningAuto = $('#screening-auto');
    const screeningPosterFile = $('#screening-poster-file');
    const screeningPosterPreview = $('#screening-poster-preview');
    const screeningPosterImage = $('#screening-poster-image');
    const screeningPosterEmpty = $('#screening-poster-empty');
    const screeningPosterRemove = $('#screening-poster-remove');
    const screeningSubmit = $('#screening-submit');
    const screeningCancelEdit = $('#screening-cancel-edit');
    const screeningsList = $('#screenings-list');
    const timelineScroll = $('#timeline-scroll');
    const scheduleTimeline = $('#schedule-timeline');
    const timelineEmpty = $('#timeline-empty');
    const timelineLegend = $('#timeline-legend');
    const timelineTooltip = $('#timeline-tooltip');
    const timelineDateLabel = $('#timeline-date-label');
    const timelinePrevBtn = $('#timeline-prev-btn');
    const timelineNextBtn = $('#timeline-next-btn');
    const timelineTodayBtn = $('#timeline-today-btn');

    const queueMedia = $('#queue-media');
    const queueAddBtn = $('#queue-add-btn');
    const queueList = $('#queue-list');
    const queueCount = $('#queue-count');
    const queueAfterModal = $('#queue-after-modal');
    const queueAfterForm = $('#queue-after-form');
    const queueAfterId = $('#queue-after-id');
    const queueAfterMedia = $('#queue-after-media');
    const queueAfterTarget = $('#queue-after-target');
    const queueAfterModalClose = $('#queue-after-modal-close');
    const queueAfterCancel = $('#queue-after-cancel');

    const afishaForm = $('#afisha-form');
    const afishaFormTitle = $('#afisha-form-title');
    const afishaId = $('#afisha-id');
    const afishaTitle = $('#afisha-title');
    const afishaDescription = $('#afisha-description');
    const afishaImage = $('#afisha-image');
    const afishaImagePreview = $('#afisha-image-preview');
    const afishaImagePreviewImg = $('#afisha-image-preview-img');
    const afishaImageEmpty = $('#afisha-image-empty');
    const afishaSubmit = $('#afisha-submit');
    const afishaCancelEdit = $('#afisha-cancel-edit');
    const afishaList = $('#afisha-list');
    const afishaCount = $('#afisha-count');

    const chatSettingsForm = $('#chat-settings-form');
    const chatEnabled = $('#chat-enabled');
    const chatSlow = $('#chat-slow');
    const chatBanned = $('#chat-banned');
    const chatBlockLinks = $('#chat-block-links');
    const chatBlockZalgo = $('#chat-block-zalgo');
    const chatBlockBannedWords = $('#chat-block-banned-words');
    const chatAntiSpam = $('#chat-antispam');
    const chatModerationList = $('#chat-moderation-list');
    const chatClearBtn = $('#chat-clear-btn');

    const settingsForm = $('#settings-form');
    const siteTitleInput = $('#site-title-input');
    const hallNameInput = $('#hall-name-input');
    const timezoneSelect = $('#timezone-select');
    const autoGraceInput = $('#auto-grace-input');
    const viewerLimitInput = $('#viewer-limit-input');
    const ipViewerLimitInput = $('#ip-viewer-limit-input');
    const snowEnabled = $('#snow-enabled');
    const externalEncodingEnabled = $('#external-encoding-enabled');
    const pairingCodeBtn = $('#pairing-code-btn');
    const pairingCodeBox = $('#pairing-code-box');
    const pairingCodeValue = $('#pairing-code-value');
    const pairingCodeExpires = $('#pairing-code-expires');
    const encodersList = $('#encoders-list');
    const encodersCount = $('#encoders-count');
    const passwordForm = $('#password-form');
    const currentPassword = $('#current-password');
    const newPassword = $('#new-password');
    const confirmPassword = $('#confirm-password');

    // --- Состояние ---
    let socket = null;
    let clock = null;
    let state = null;
    let authenticated = false;
    let formsInitialized = false;
    let currentTab = 'live';
    let refreshInFlight = false;
    let refreshQueued = false;
    let refreshTimer = null;
    let seekDragging = false;
    let timezonePopulated = false;
    let activeUploadXhr = null;
    let activeUploadId = null;
    let uploadCancelled = false;
    let restrictionsRefreshTimer = null;
    let restrictionSubmitting = false;
    let afishaSubmitting = false;
    let screeningSubmitting = false;
    let afishaObjectUrl = '';
    let screeningPosterObjectUrl = '';
    let screeningRemovePoster = false;
    let pairingCodeExpiresAt = null;
    let visitorsItems = [];
    let visitorsTotal = 0;
    let visitorsLimit = 50;
    let visitorsLoading = false;
    let visitorsTimer = null;
    let pendingScreeningPosterFile = null;
    let pendingAfishaFile = null;
    let screeningAutoDefault = true;
    let timelineDateKey = '';
    let activeTimelineBar = null;

    function initSocket() {
        if (socket) return;
        socket = socketIo();
        clock = createClock(socket);

        socket.on('connect', async () => {
            connBanner.classList.add('hidden');
            if (!authenticated) return;
            await clock.sync();
            renderPlayback();
            refreshState();
        });
        socket.on('disconnect', () => {
            if (authenticated) connBanner.classList.remove('hidden');
        });
        socket.on('connect_error', () => {
            if (authenticated) connBanner.classList.remove('hidden');
        });
        socket.on('playback:state', (snapshot) => {
            if (!state) return;
            state.playback = snapshot;
            renderPlayback();
            renderScreenings();
        });
        socket.on('admin:users', (users) => {
            if (!state) return;
            state.users = users || [];
            renderUsers();
        });
        socket.on('admin:refresh', () => scheduleRefresh(250));
        socket.on('schedule:changed', () => scheduleRefresh(200));
        socket.on('settings:updated', () => scheduleRefresh(150));
        socket.on('chat:status', () => scheduleRefresh(150));
        socket.on('chat:message', () => scheduleRefresh(150));
        socket.on('chat:deleted', () => scheduleRefresh(150));
        socket.on('chat:cleared', () => scheduleRefresh(150));
    }

    function scheduleRefresh(delay = 150) {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => refreshState(), delay);
    }

    async function handleError(err, fallback = 'Произошла ошибка') {
        if (err && err.status === 401) {
            onUnauthorized();
            return;
        }
        showToast((err && err.message) || fallback, 'error');
    }

    class UploadCancelledError extends Error {
        constructor() {
            super('Загрузка отменена');
            this.cancelled = true;
        }
    }

    function delay(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function sendUploadChunk(uploadId, index, blob, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            activeUploadXhr = xhr;
            let settled = false;
            const finish = (fn, value) => {
                if (settled) return;
                settled = true;
                if (activeUploadXhr === xhr) activeUploadXhr = null;
                fn(value);
            };
            xhr.open('PUT', apiUrl(`/api/admin/media/upload/${encodeURIComponent(uploadId)}/chunk/${index}`));
            xhr.withCredentials = true;
            xhr.setRequestHeader('Content-Type', 'application/octet-stream');
            const token = getAdminToken();
            if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
            xhr.timeout = 5 * 60 * 1000;
            xhr.upload.onprogress = (ev) => {
                if (ev.lengthComputable && onProgress) onProgress(ev.loaded, ev.total);
            };
            xhr.onload = () => {
                let data = null;
                try {
                    data = JSON.parse(xhr.responseText);
                } catch {
                    data = null;
                }
                if (xhr.status === 401) {
                    onUnauthorized();
                    finish(reject, new Error('Требуется повторный вход'));
                    return;
                }
                if (xhr.status >= 200 && xhr.status < 300) {
                    finish(resolve, data);
                    return;
                }
                const err = new Error(
                    (data && data.error && data.error.message) || `Ошибка загрузки части (${xhr.status})`
                );
                err.status = xhr.status;
                err.code = data && data.error && data.error.code;
                finish(reject, err);
            };
            xhr.onerror = () => finish(reject, new Error('Ошибка сети при загрузке файла'));
            xhr.onabort = () => finish(reject, new UploadCancelledError());
            xhr.ontimeout = () => finish(reject, new Error('Превышено время ожидания загрузки части'));
            xhr.send(blob);
        });
    }

    async function refreshState() {
        if (!authenticated) return;
        if (refreshInFlight) {
            refreshQueued = true;
            return;
        }
        refreshInFlight = true;
        try {
            const data = await api('/api/admin/state');
            state = data;
            renderAll();
            if (currentTab === 'live') loadVisitors();
        } catch (err) {
            if (err.status === 401) onUnauthorized();
            // сетевые ошибки не спамим: баннер соединения уже показан
        } finally {
            refreshInFlight = false;
            if (refreshQueued) {
                refreshQueued = false;
                scheduleRefresh(50);
            }
        }
    }

    async function loadVisitors() {
        if (!authenticated || visitorsLoading) return;
        visitorsLoading = true;
        try {
            const search = visitorsSearch ? visitorsSearch.value.trim() : '';
            const query = new URLSearchParams({
                search,
                limit: String(visitorsLimit),
                offset: '0'
            });
            const data = await api(`/api/admin/visitors?${query.toString()}`);
            visitorsItems = data.items || [];
            visitorsTotal = Number(data.total) || 0;
            renderVisitors();
        } catch (err) {
            if (err && err.status === 401) onUnauthorized();
        } finally {
            visitorsLoading = false;
        }
    }

    function renderVisitors() {
        if (!visitorsList) return;
        visitorsList.textContent = '';
        const { mutes, bans } = restrictionMaps();
        if (visitorsCount) {
            visitorsCount.textContent = `${visitorsTotal} чел.`;
        }
        if (visitorsClearBtn) {
            visitorsClearBtn.disabled = visitorsTotal === 0;
        }
        if (!visitorsItems.length) {
            visitorsList.appendChild(emptyRow(5, 'Сохранённых пользователей пока нет'));
            if (visitorsMoreBtn) visitorsMoreBtn.classList.add('hidden');
            return;
        }
        for (const visitor of visitorsItems) {
            const tr = document.createElement('tr');
            const tdNick = document.createElement('td');
            tdNick.dataset.label = 'Никнейм';
            appendNickname(tdNick, visitor.nickname, visitor.emoji);
            const tdIp = document.createElement('td');
            tdIp.dataset.label = 'IP-адрес';
            tdIp.appendChild(makeEl('code', '', visitor.ip || '—'));
            const tdSeen = document.createElement('td');
            tdSeen.dataset.label = 'Последний вход';
            tdSeen.textContent =
                state && state.settings
                    ? formatDateTime(visitor.lastSeenAt, state.settings.timezone)
                    : '—';
            const tdStatus = document.createElement('td');
            tdStatus.dataset.label = 'Статус';
            const statusWrap = makeEl('div', 'row-actions');
            if (visitor.online) statusWrap.appendChild(makeBadge('Онлайн', 'ready'));
            const muted = mutes.get(visitor.ip);
            const banned = bans.get(visitor.ip);
            if (banned) statusWrap.appendChild(makeBadge('Бан', 'failed'));
            else if (muted) statusWrap.appendChild(makeBadge('Мут', 'paused'));
            if (!statusWrap.childNodes.length) statusWrap.appendChild(makeEl('span', 'muted small', 'Офлайн'));
            tdStatus.appendChild(statusWrap);
            const tdActions = document.createElement('td');
            tdActions.dataset.label = 'Действия';
            const actions = makeEl('div', 'row-actions');
            const ip = visitor.ip || '';
            if (banned) {
                actions.appendChild(makeIpButton('Разбанить', 'unban', ip, 'btn btn-secondary btn-small'));
            } else if (muted) {
                actions.appendChild(makeIpButton('Размутить', 'unmute', ip, 'btn btn-secondary btn-small'));
                actions.appendChild(makeIpButton('Забанить', 'ban', ip, 'btn btn-danger btn-small'));
            } else {
                actions.appendChild(makeIpButton('Замутить', 'mute', ip));
                actions.appendChild(makeIpButton('Забанить', 'ban', ip, 'btn btn-danger btn-small'));
            }
            const deleteBtn = makeButton('Удалить', {
                action: 'delete-visitor',
                className: 'btn btn-danger btn-small'
            });
            deleteBtn.dataset.visitorId = String(visitor.id);
            deleteBtn.dataset.nickname = visitor.nickname || '';
            deleteBtn.dataset.ip = ip;
            actions.appendChild(deleteBtn);
            tdActions.appendChild(actions);
            tr.append(tdNick, tdIp, tdSeen, tdStatus, tdActions);
            visitorsList.appendChild(tr);
        }
        if (visitorsMoreBtn) {
            visitorsMoreBtn.classList.toggle('hidden', visitorsItems.length >= visitorsTotal);
        }
    }

    function renderAll() {
        if (!state) return;
        renderMediaSelects();
        renderPlayback();
        renderUsers();
        renderVisitors();
        renderRestrictions();
        renderStorage();
        renderIntros();
        renderAds();
        renderMedia();
        renderScreenings();
        renderQueue();
        renderAfishaPosters();
        renderEncoders();
        renderChatModeration();
        if (!formsInitialized) {
            fillSettingsForms();
            formsInitialized = true;
        }
    }

    // --- Авторизация ---
    function showLoginError(message) {
        adminLoginError.textContent = message;
        adminLoginError.classList.remove('hidden');
    }

    function showLogin() {
        authenticated = false;
        setAdminToken('');
        if (activeUploadXhr) {
            uploadCancelled = false;
            try {
                activeUploadXhr.abort();
            } catch {
                // ignore
            }
            activeUploadXhr = null;
        }
        activeUploadId = null;
        closeRestrictionModal();
        adminLogin.classList.remove('hidden');
        adminApp.classList.add('hidden');
        logoutBtn.classList.add('hidden');
        connBanner.classList.add('hidden');
        if (socket) socket.disconnect();
    }

    function onUnauthorized() {
        showLogin();
        showLoginError('Сессия истекла. Войдите снова.');
    }

    function onAuthenticated() {
        authenticated = true;
        formsInitialized = false;
        adminLogin.classList.add('hidden');
        adminApp.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
        adminLoginError.classList.add('hidden');
        adminPassword.value = '';
        initSocket();
        socket.auth = getAdminToken() ? { token: getAdminToken() } : {};
        if (!socket.connected) socket.connect();
        refreshState();
    }

    adminLoginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        adminLoginError.classList.add('hidden');
        const username = adminUsername.value.trim();
        const password = adminPassword.value;
        if (!username || !password) {
            showLoginError('Введите логин и пароль');
            return;
        }
        adminLoginBtn.disabled = true;
        try {
            const data = await api('/api/admin/login', { method: 'POST', body: { username, password } });
            setAdminToken(data && data.token);
            onAuthenticated();
            showToast('Вход выполнен', 'success');
        } catch (err) {
            showLoginError(err.message || 'Не удалось войти');
        } finally {
            adminLoginBtn.disabled = false;
        }
    });

    logoutBtn.addEventListener('click', async () => {
        try {
            await api('/api/admin/logout', { method: 'POST' });
        } catch {
            // всё равно выходим локально
        }
        authenticated = false;
        setAdminToken('');
        if (socket) socket.disconnect();
        location.reload();
    });

    // --- Вкладки ---
    function switchTab(tab) {
        currentTab = tab;
        tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
        tabPanels.forEach((panel) => panel.classList.toggle('active', panel.dataset.tabPanel === tab));
        const activeBtn = tabButtons.find((btn) => btn.dataset.tab === tab);
        if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
            try {
                activeBtn.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
            } catch {
                // ignore older browsers
            }
        }
        if (authenticated) refreshState();
    }

    tabButtons.forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

    if (visitorsSearch) {
        visitorsSearch.addEventListener('input', () => {
            clearTimeout(visitorsTimer);
            visitorsTimer = setTimeout(() => {
                visitorsLimit = 50;
                loadVisitors();
            }, 300);
        });
    }
    if (visitorsMoreBtn) {
        visitorsMoreBtn.addEventListener('click', () => {
            visitorsLimit += 50;
            loadVisitors();
        });
    }

    // --- Общие помощники ---
    function makeEl(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function makeButton(label, { action, id, className = 'btn btn-secondary btn-small', title, disabled = false, type = 'button' }) {
        const btn = document.createElement('button');
        btn.type = type;
        btn.className = className;
        btn.textContent = label;
        if (action) btn.dataset.action = action;
        if (id !== undefined) btn.dataset.id = String(id);
        if (title) btn.title = title;
        btn.disabled = Boolean(disabled);
        return btn;
    }

    function makeBadge(text, status) {
        const badge = makeEl('span', `badge badge-${status}`, text);
        return badge;
    }

    function appendNickname(parent, nickname, emoji) {
        if (emoji) {
            const badge = makeEl('span', 'message-author-emoji', emoji);
            badge.setAttribute('aria-hidden', 'true');
            parent.appendChild(badge);
        }
        parent.appendChild(makeEl('strong', '', nickname));
    }

    function makeIpButton(label, action, ip, className = 'btn btn-secondary btn-small') {
        const btn = makeButton(label, { action, className });
        btn.dataset.ip = ip;
        return btn;
    }

    function restrictionMaps() {
        const source = (state && state.restrictions) || { mutes: [], bans: [] };
        return {
            mutes: new Map((source.mutes || []).map((item) => [item.ip, item])),
            bans: new Map((source.bans || []).map((item) => [item.ip, item]))
        };
    }

    function emptyRow(colspan, text) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = colspan;
        td.className = 'table-empty';
        td.textContent = text;
        tr.appendChild(td);
        return tr;
    }

    function setImagePreview({ img, wrap, empty, url, emptyText }) {
        if (url) {
            img.src = url;
            wrap.classList.remove('hidden');
            empty.classList.add('hidden');
        } else {
            img.removeAttribute('src');
            wrap.classList.add('hidden');
            empty.textContent = emptyText || '';
            empty.classList.remove('hidden');
        }
    }

    function releaseObjectUrl(stateKey) {
        if (stateKey === 'afisha' && afishaObjectUrl) {
            URL.revokeObjectURL(afishaObjectUrl);
            afishaObjectUrl = '';
        }
        if (stateKey === 'screening' && screeningPosterObjectUrl) {
            URL.revokeObjectURL(screeningPosterObjectUrl);
            screeningPosterObjectUrl = '';
        }
    }

    function enableImagePaste(input, { onFile, maxBytes = 5 * 1024 * 1024 } = {}) {
        if (!input) return;
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        const field = input.closest('.field') || input.parentElement || input;
        if (field && field !== input) {
            field.tabIndex = 0;
            field.classList.add('image-paste-zone');
            field.title = 'Можно вставить картинку из буфера (Ctrl+V)';
        }
        const handlePaste = (e) => {
            const clipboard = e.clipboardData;
            if (!clipboard) return;
            let file = null;
            if (clipboard.files && clipboard.files.length) {
                file = Array.from(clipboard.files).find((item) => item.type && item.type.startsWith('image/')) || null;
            }
            if (!file && clipboard.items) {
                for (const item of clipboard.items) {
                    if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
                        file = item.getAsFile();
                        if (file) break;
                    }
                }
            }
            if (!file) return;
            e.preventDefault();
            if (!allowedTypes.includes(file.type)) {
                showToast('Можно вставить только JPEG, PNG или WebP', 'error');
                return;
            }
            if (file.size > maxBytes) {
                showToast('Картинка больше 5 МБ — выберите файл меньше', 'error');
                return;
            }
            const named = file.name
                ? file
                : new File([file], `clipboard-${Date.now()}.${file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'}`, {
                      type: file.type
                  });
            if (typeof DataTransfer !== 'undefined') {
                try {
                    const transfer = new DataTransfer();
                    transfer.items.add(named);
                    input.files = transfer.files;
                } catch {
                    // браузер не даёт подменить files — форма возьмёт файл из onFile
                }
            }
            if (onFile) onFile(named);
            showToast('Картинка вставлена из буфера', 'success');
        };
        field.addEventListener('paste', handlePaste);
    }

    // --- Селекты медиа ---
    function fillMediaSelect(select, items, placeholder) {
        const previous = select.value;
        select.textContent = '';
        if (!items.length) {
            const option = document.createElement('option');
            option.value = '';
            option.textContent = placeholder;
            select.appendChild(option);
            select.disabled = true;
            return;
        }
        select.disabled = false;
        for (const item of items) {
            const option = document.createElement('option');
            option.value = String(item.id);
            const info = item.external ? 'внешний плеер · вручную' : formatDuration(item.durationSec);
            option.textContent = `${item.title} · ${info}`;
            select.appendChild(option);
        }
        if (Array.from(select.options).some((o) => o.value === previous)) select.value = previous;
    }

    function isScheduleMedia(item) {
        return Boolean(
            item &&
                item.status === 'ready' &&
                Number(item.durationSec) > 0 &&
                (!item.external || item.external.scheduleAllowed === true)
        );
    }

    function renderMediaSelects() {
        const ready = state.media.filter((m) => m.status === 'ready');
        const scheduleReady = ready.filter(isScheduleMedia);
        fillMediaSelect(liveMediaSelect, ready, 'Нет готовых фильмов');
        fillMediaSelect(queueMedia, scheduleReady, 'Нет подходящих фильмов');
        fillMediaSelect(queueAfterMedia, scheduleReady, 'Нет подходящих фильмов');
    }

    // --- Эфир ---
    function computeLivePosition(snapshot) {
        if (!snapshot || !snapshot.active) return 0;
        let pos = Number(snapshot.positionSec) || 0;
        if (snapshot.isPlaying) {
            pos += Math.max(0, clock.now() - Number(snapshot.serverTimeMs || 0)) / 1000;
        }
        return Math.min(Math.max(pos, 0), Number(snapshot.durationSec) || 0);
    }

    function renderPlayback() {
        if (!state) return;
        const snap = state.playback;
        const active = Boolean(snap && snap.active);
        liveIdle.classList.toggle('hidden', active);
        liveActive.classList.toggle('hidden', !active);
        if (!active) {
            liveStateBadge.textContent = 'Свободно';
            liveStateBadge.className = 'badge badge-idle';
            liveCurrent.textContent = '0:00';
            liveDuration.textContent = '0:00';
            seekRange.max = '100';
            seekRange.value = '0';
            seekRange.disabled = false;
            liveManualNote.classList.add('hidden');
            liveSeekLine.classList.remove('hidden');
            btnPause.classList.remove('hidden');
            btnResume.classList.remove('hidden');
            btnRestart.classList.remove('hidden');
            return;
        }
        liveStateBadge.textContent = snap.phase === 'ad' ? (snap.isPlaying ? 'Реклама' : 'Пауза') : snap.isPlaying ? 'Идёт показ' : 'Пауза';
        liveStateBadge.className = `badge ${snap.isPlaying ? 'badge-live' : 'badge-paused'}`;
        const isAd = snap.phase === 'ad';
        const isIntro = snap.phase === 'intro';
        const manual = Boolean(snap.media && snap.media.external && snap.media.external.control === 'manual');
        liveTitle.textContent = isAd ? 'Реклама' : isIntro ? 'Вступление' : snap.media ? snap.media.title : 'Фильм';
        const meta = [];
        if ((isAd || isIntro) && snap.media) {
            meta.push(`Перед фильмом «${snap.media.title}»`);
        } else if (snap.media && snap.media.genre) {
            meta.push(snap.media.genre);
        }
        if (isAd && snap.ad && snap.ad.total > 1) {
            meta.push(`Ролик ${snap.ad.position} из ${snap.ad.total}`);
        }
        if (manual) meta.push('внешний плеер · ручной режим');
        else meta.push(`Длительность ${formatDuration(snap.durationSec)}`);
        if (snap.screeningId) meta.push(`Сеанс #${snap.screeningId}`);
        liveMeta.textContent = meta.join(' · ');
        liveManualNote.classList.toggle('hidden', !manual);
        liveSeekLine.classList.toggle('hidden', manual);
        seekRange.disabled = manual;
        btnPause.classList.toggle('hidden', manual);
        btnResume.classList.toggle('hidden', manual);
        btnRestart.classList.toggle('hidden', manual);
        btnPause.disabled = !snap.isPlaying;
        btnResume.disabled = Boolean(snap.isPlaying);
        seekRange.max = String(Math.max(0.1, Number(snap.durationSec) || 0));
        liveDuration.textContent = manual ? 'Вручную' : formatDuration(snap.durationSec);
        tickLive();
    }

    function tickLive() {
        if (!state || !state.playback || !state.playback.active) return;
        const snap = state.playback;
        const pos = computeLivePosition(snap);
        liveCurrent.textContent = formatDuration(pos);
        if (!seekDragging) seekRange.value = String(pos);
    }

    setInterval(tickLive, 500);
    setInterval(() => {
        if (authenticated && socket && socket.connected) clock.sync().then(renderPlayback);
    }, 30000);

    seekRange.addEventListener('pointerdown', () => {
        seekDragging = true;
    });
    window.addEventListener('pointerup', () => {
        if (seekDragging) {
            seekDragging = false;
            tickLive();
        }
    });
    seekRange.addEventListener('input', () => {
        seekDragging = true;
        liveCurrent.textContent = formatDuration(Number(seekRange.value) || 0);
    });
    seekRange.addEventListener('change', async () => {
        seekDragging = false;
        const position = Number(seekRange.value) || 0;
        try {
            const data = await api('/api/admin/playback/seek', { method: 'POST', body: { positionSec: position } });
            state.playback = data.playback;
            renderPlayback();
        } catch (err) {
            await handleError(err, 'Не удалось перемотать видео');
        }
    });

    btnPause.addEventListener('click', async () => {
        try {
            const data = await api('/api/admin/playback/pause', { method: 'POST' });
            state.playback = data.playback;
            renderPlayback();
        } catch (err) {
            await handleError(err, 'Не удалось поставить паузу');
        }
    });

    btnResume.addEventListener('click', async () => {
        try {
            const data = await api('/api/admin/playback/resume', { method: 'POST' });
            state.playback = data.playback;
            renderPlayback();
        } catch (err) {
            await handleError(err, 'Не удалось продолжить показ');
        }
    });

    btnRestart.addEventListener('click', async () => {
        await seekTo(0);
    });

    btnEnd.addEventListener('click', async () => {
        const queueSize = (state.queue || []).length;
        const message = queueSize
            ? `Завершить показ для всех зрителей? Следующий фильм из очереди (${queueSize}) запустится автоматически.`
            : 'Завершить показ для всех зрителей?';
        if (!confirm(message)) return;
        try {
            const data = await api('/api/admin/playback/end', { method: 'POST' });
            state.playback = data.playback;
            renderPlayback();
            showToast(data.playback && data.playback.active ? 'Запущен следующий фильм из очереди' : 'Показ завершён', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось завершить показ');
        }
    });

    async function seekTo(seconds) {
        try {
            const data = await api('/api/admin/playback/seek', { method: 'POST', body: { positionSec: seconds } });
            state.playback = data.playback;
            renderPlayback();
        } catch (err) {
            await handleError(err, 'Не удалось перемотать видео');
        }
    }

    liveStartForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const mediaId = Number(liveMediaSelect.value);
        if (!mediaId) {
            showToast('Выберите готовый фильм', 'error');
            return;
        }
        if (state.playback && state.playback.active) {
            if (!confirm('Сейчас идёт другой показ. Заменить его выбранным фильмом?')) return;
        }
        try {
            const data = await api('/api/admin/playback/start', { method: 'POST', body: { mediaId } });
            state.playback = data.playback;
            renderPlayback();
            renderScreenings();
            showToast('Показ запущен для всех зрителей', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось запустить показ');
        }
    });

    function renderUsers() {
        usersList.textContent = '';
        const users = state.users || [];
        const { mutes, bans } = restrictionMaps();
        usersCount.textContent = `${users.length} чел.`;
        if (!users.length) {
            usersList.appendChild(emptyRow(4, 'В зале пока нет зрителей'));
            return;
        }
        for (const user of users) {
            const tr = document.createElement('tr');
            const tdNick = document.createElement('td');
            tdNick.dataset.label = 'Никнейм';
            appendNickname(tdNick, user.nickname, user.emoji);
            const tdIp = document.createElement('td');
            tdIp.dataset.label = 'IP-адрес';
            tdIp.appendChild(makeEl('code', '', user.ip || '—'));
            const tdBrowser = document.createElement('td');
            tdBrowser.dataset.label = 'Браузер';
            tdBrowser.className = 'browser-cell';
            tdBrowser.textContent = user.browser || '—';
            const tdActions = document.createElement('td');
            tdActions.dataset.label = 'Действия';
            const actions = makeEl('div', 'row-actions');
            const ip = user.ip || '';
            const muted = mutes.get(ip);
            const banned = bans.get(ip);
            if (banned) {
                actions.appendChild(makeBadge('Бан', 'failed'));
                actions.appendChild(makeIpButton('Разбанить', 'unban', ip, 'btn btn-secondary btn-small'));
            } else if (muted) {
                actions.appendChild(makeBadge('Мут', 'paused'));
                actions.appendChild(makeIpButton('Размутить', 'unmute', ip, 'btn btn-secondary btn-small'));
                actions.appendChild(makeIpButton('Забанить', 'ban', ip, 'btn btn-danger btn-small'));
            } else {
                actions.appendChild(makeIpButton('Замутить', 'mute', ip));
                actions.appendChild(makeIpButton('Забанить', 'ban', ip, 'btn btn-danger btn-small'));
            }
            tdActions.appendChild(actions);
            tr.append(tdNick, tdIp, tdBrowser, tdActions);
            usersList.appendChild(tr);
        }
    }

    function renderRestrictions() {
        if (!restrictionsList) return;
        restrictionsList.textContent = '';
        const { mutes, bans } = restrictionMaps();
        const items = [];
        for (const ban of bans.values()) items.push({ ...ban, type: 'ban' });
        for (const mute of mutes.values()) items.push({ ...mute, type: 'mute' });
        items.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
        restrictionsCount.textContent = `${items.length} шт.`;

        if (!items.length) {
            restrictionsList.appendChild(emptyRow(5, 'Активных мутов и банов нет'));
        } else {
            const tz = state.settings.timezone;
            for (const item of items) {
                const tr = document.createElement('tr');
                const tdIp = document.createElement('td');
                tdIp.dataset.label = 'IP-адрес';
                tdIp.appendChild(makeEl('code', '', item.ip));
                const tdType = document.createElement('td');
                tdType.dataset.label = 'Тип';
                tdType.appendChild(makeBadge(item.type === 'ban' ? 'Бан' : 'Мут', item.type === 'ban' ? 'failed' : 'paused'));
                const tdReason = document.createElement('td');
                tdReason.dataset.label = 'Причина';
                tdReason.className = 'restriction-reason-cell';
                tdReason.textContent = item.reason;
                const tdUntil = document.createElement('td');
                tdUntil.dataset.label = 'Действует до';
                tdUntil.textContent = formatRestrictionUntil(item.expiresAt, tz);
                const tdActions = document.createElement('td');
                tdActions.dataset.label = 'Действия';
                const actions = makeEl('div', 'row-actions');
                actions.appendChild(
                    makeIpButton(
                        item.type === 'ban' ? 'Разбанить' : 'Размутить',
                        item.type === 'ban' ? 'unban' : 'unmute',
                        item.ip,
                        'btn btn-secondary btn-small'
                    )
                );
                tdActions.appendChild(actions);
                tr.append(tdIp, tdType, tdReason, tdUntil, tdActions);
                restrictionsList.appendChild(tr);
            }
        }

        if (restrictionsRefreshTimer) {
            clearTimeout(restrictionsRefreshTimer);
            restrictionsRefreshTimer = null;
        }
        const upcoming = items
            .map((item) => Number(item.expiresAt) || 0)
            .filter((value) => value > Date.now());
        if (upcoming.length) {
            const delay = Math.min(Math.min(...upcoming) - Date.now() + 1200, 2147483647);
            restrictionsRefreshTimer = setTimeout(() => {
                if (authenticated) refreshState();
            }, Math.max(1000, delay));
        }
    }

    function restrictionWarningText(kind, ip) {
        const own = Boolean(state && state.adminIp && ip && state.adminIp === ip);
        if (!own) return '';
        if (kind === 'ban') {
            return 'Это ваш IP. Бан не заблокирует админку, но закроет вам доступ к залу и видео.';
        }
        return 'Это ваш IP. Мут не заблокирует админку, но ограничит ваш чат в зале.';
    }

    function openRestrictionModal(kind, ip) {
        const cleanIp = String(ip || '').trim();
        if (!cleanIp) {
            showToast('Укажите IP-адрес', 'error');
            return;
        }
        restrictionIp.value = cleanIp;
        restrictionKind.value = kind;
        restrictionModalTitle.textContent = kind === 'ban' ? 'Забанить IP' : 'Замутить IP';
        restrictionTarget.textContent = `IP-адрес: ${cleanIp}`;
        restrictionReason.value = '';
        restrictionDuration.value = '60';
        restrictionCustom.classList.add('hidden');
        restrictionCustomValue.value = '2';
        restrictionCustomUnit.value = 'hours';
        const warning = restrictionWarningText(kind, cleanIp.toLowerCase());
        restrictionWarning.textContent = warning;
        restrictionWarning.classList.toggle('hidden', !warning);
        restrictionSubmit.textContent = kind === 'ban' ? 'Забанить' : 'Замутить';
        restrictionSubmit.className = kind === 'ban' ? 'btn btn-danger' : 'btn btn-primary';
        restrictionSubmit.disabled = false;
        restrictionSubmitting = false;
        restrictionModal.classList.remove('hidden');
        setTimeout(() => restrictionReason.focus(), 30);
    }

    function closeRestrictionModal() {
        restrictionModal.classList.add('hidden');
        restrictionSubmitting = false;
        restrictionSubmit.disabled = false;
    }

    function collectRestrictionDuration() {
        const value = restrictionDuration.value;
        if (value === 'forever') return null;
        let minutes;
        if (value === 'custom') {
            const amount = Number(restrictionCustomValue.value);
            const unit = restrictionCustomUnit.value;
            const multipliers = { minutes: 1, hours: 60, days: 1440 };
            const multiplier = multipliers[unit] || 1;
            if (!Number.isInteger(amount) || amount < 1) {
                showToast('Свой срок: целое число больше нуля', 'error');
                return undefined;
            }
            minutes = amount * multiplier;
        } else {
            minutes = Number(value);
        }
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 525600) {
            showToast('Срок должен быть от 1 минуты до 365 дней', 'error');
            return undefined;
        }
        return minutes;
    }

    async function applyRestrictionAction(action, ip) {
        const cleanIp = String(ip || '').trim();
        if (!cleanIp) return;
        if (action === 'mute' || action === 'ban') {
            openRestrictionModal(action, cleanIp);
            return;
        }
        const isUnban = action === 'unban';
        const question = isUnban
            ? `Разбанить IP ${cleanIp}? Доступ к кинотеатру вернётся.`
            : `Размутить IP ${cleanIp}? Зритель снова сможет писать в чат.`;
        if (!confirm(question)) return;
        try {
            const endpoint = isUnban ? '/api/admin/restrictions/unban' : '/api/admin/restrictions/unmute';
            await api(endpoint, { method: 'POST', body: { ip: cleanIp } });
            showToast(isUnban ? 'Бан снят' : 'Мут снят', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, isUnban ? 'Не удалось разбанить IP' : 'Не удалось размутить IP');
        }
    }

    async function deleteVisitorEntry(id, nickname, ip) {
        if (!id) return;
        const label = nickname ? `«${nickname}»` : 'без ника';
        const ipPart = ip ? ` (IP ${ip})` : '';
        if (!confirm(`Удалить запись пользователя ${label}${ipPart}? Муты и баны не снимутся.`)) return;
        try {
            await api(`/api/admin/visitors/${encodeURIComponent(id)}`, { method: 'DELETE' });
            visitorsItems = visitorsItems.filter((item) => String(item.id) !== String(id));
            visitorsTotal = Math.max(0, visitorsTotal - 1);
            renderVisitors();
            showToast('Запись пользователя удалена', 'success');
            loadVisitors();
        } catch (err) {
            await handleError(err, 'Не удалось удалить запись пользователя');
        }
    }

    async function clearAllVisitors() {
        if (!visitorsTotal) return;
        const question = `Удалить все записи пользователей? Всего: ${visitorsTotal}. Муты, баны и сообщения чата останутся.`;
        if (!confirm(question)) return;
        try {
            const res = await api('/api/admin/visitors/clear', { method: 'POST' });
            visitorsItems = [];
            visitorsTotal = 0;
            visitorsLimit = 50;
            renderVisitors();
            showToast(`Удалено записей: ${Number(res && res.removed) || 0}`, 'success');
            loadVisitors();
        } catch (err) {
            await handleError(err, 'Не удалось очистить пользователей');
        }
    }

    function onRestrictionTableClick(e) {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        if (btn.dataset.action === 'delete-visitor') {
            deleteVisitorEntry(btn.dataset.visitorId, btn.dataset.nickname, btn.dataset.ip);
            return;
        }
        applyRestrictionAction(btn.dataset.action, btn.dataset.ip);
    }

    usersList.addEventListener('click', onRestrictionTableClick);
    if (visitorsList) visitorsList.addEventListener('click', onRestrictionTableClick);
    restrictionsList.addEventListener('click', onRestrictionTableClick);
    if (visitorsClearBtn) visitorsClearBtn.addEventListener('click', clearAllVisitors);

    restrictionDuration.addEventListener('change', () => {
        restrictionCustom.classList.toggle('hidden', restrictionDuration.value !== 'custom');
    });
    restrictionModal.addEventListener('click', (e) => {
        if (e.target === restrictionModal) closeRestrictionModal();
    });
    restrictionModalClose.addEventListener('click', closeRestrictionModal);
    restrictionCancel.addEventListener('click', closeRestrictionModal);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !restrictionModal.classList.contains('hidden')) closeRestrictionModal();
    });

    restrictionForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (restrictionSubmitting) return;
        const ip = restrictionIp.value.trim();
        const kind = restrictionKind.value === 'ban' ? 'ban' : 'mute';
        const reason = restrictionReason.value.trim();
        if (!reason) {
            showToast('Укажите причину ограничения', 'error');
            restrictionReason.focus();
            return;
        }
        const durationMinutes = collectRestrictionDuration();
        if (durationMinutes === undefined) return;
        restrictionSubmitting = true;
        restrictionSubmit.disabled = true;
        try {
            await api(`/api/admin/restrictions/${kind}`, {
                method: 'POST',
                body: { ip, reason, durationMinutes }
            });
            closeRestrictionModal();
            showToast(kind === 'ban' ? 'IP-адрес забанен' : 'IP-адрес заглушён', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, kind === 'ban' ? 'Не удалось забанить IP' : 'Не удалось замутить IP');
        } finally {
            restrictionSubmitting = false;
            restrictionSubmit.disabled = false;
        }
    });

    manualMuteBtn.addEventListener('click', () => openRestrictionModal('mute', manualIp.value));
    manualBanBtn.addEventListener('click', () => openRestrictionModal('ban', manualIp.value));
    manualIp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            openRestrictionModal('mute', manualIp.value);
        }
    });

    // --- Место на диске и видео перед показом ---
    function formatStorageBytes(value) {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0) return '—';
        if (n === 0) return '0 Б';
        return formatBytes(n);
    }

    function renderStorage() {
        if (!state) return;
        const storage = state.storage || {};
        const hasData =
            storage.totalBytes !== null &&
            storage.totalBytes !== undefined &&
            storage.freeBytes !== null &&
            storage.freeBytes !== undefined &&
            storage.usedBytes !== null &&
            storage.usedBytes !== undefined;
        const minFree = Number(storage.minFreeBytes) || 0;
        if (!hasData) {
            storageStatus.textContent = 'Нет данных';
            storageStatus.className = 'badge badge-idle';
            storageInfo.textContent = 'Сервер не смог определить свободное место на диске.';
            storageBarFill.style.width = '0%';
            storageBarFill.classList.remove('storage-low');
            storageHint.textContent = minFree
                ? `Резерв свободного места: ${formatStorageBytes(minFree)}.`
                : '';
            return;
        }
        const total = Number(storage.totalBytes);
        const free = Number(storage.freeBytes);
        const used = Number(storage.usedBytes);
        const low = free < minFree;
        const usedPercent = total > 0 ? Math.round((used / total) * 100) : 0;
        storageStatus.textContent = low ? 'Мало места' : 'Достаточно';
        storageStatus.className = `badge ${low ? 'badge-paused' : 'badge-live'}`;
        storageInfo.textContent = `Свободно ${formatStorageBytes(free)} из ${formatStorageBytes(total)} · занято ${formatStorageBytes(used)}`;
        storageBarFill.style.width = `${Math.min(100, Math.max(0, usedPercent))}%`;
        storageBarFill.classList.toggle('storage-low', low);
        storageHint.textContent = low
            ? `Свободного места меньше резерва (${formatStorageBytes(minFree)}). Новые загрузки и обработка могут быть остановлены.`
            : `Резерв свободного места: ${formatStorageBytes(minFree)}. Размер загружаемых файлов ограничен только свободным местом на диске.`;
    }

    function renderIntros() {
        if (!state) return;
        const items = state.intros || [];
        const settings = state.settings || {};
        if (introShuffle) introShuffle.checked = Boolean(settings.shuffleIntros);
        if (introOnceDay) introOnceDay.checked = Boolean(settings.introsOncePerDay);
        const selectedIds = Array.isArray(settings.introMediaIds)
            ? settings.introMediaIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
            : settings.introMediaId
              ? [Number(settings.introMediaId)]
              : [];
        const selectedSet = new Set(selectedIds);
        const selectedNames = items.filter((item) => selectedSet.has(item.id)).map((item) => item.title);
        introSelectedLabel.textContent = selectedNames.length
            ? `Выбрано заставок: ${selectedNames.length}${selectedNames.length <= 2 ? ` (${selectedNames.join(', ')})` : ''}`
            : selectedIds.length
              ? 'Выбранные заставки не найдены'
              : 'Заставки не выбраны';
        introClearBtn.disabled = !selectedIds.length;
        introList.textContent = '';
        if (!items.length) {
            introList.appendChild(emptyRow(4, 'Видео перед показом ещё не загружено.'));
            return;
        }
        for (const item of items) {
            const tr = document.createElement('tr');
            tr.dataset.mediaId = String(item.id);

            const tdFilm = document.createElement('td');
            tdFilm.dataset.label = 'Видео';
            const filmWrap = makeEl('div', 'media-film');
            const poster = makeEl('div', 'media-poster');
            if (item.posterUrl) {
                const img = document.createElement('img');
                img.src = assetUrl(item.posterUrl);
                img.alt = '';
                img.loading = 'lazy';
                poster.appendChild(img);
            } else {
                poster.textContent = 'ИТД';
            }
            const filmText = makeEl('div', 'media-film-text');
            const titleLine = makeEl('div', 'intro-title-line');
            titleLine.appendChild(makeEl('strong', '', item.title));
            if (selectedSet.has(item.id)) {
                titleLine.appendChild(makeEl('span', 'badge badge-live', 'Показывается'));
            }
            filmText.appendChild(titleLine);
            if (item.originalName) {
                const info = makeEl('span', 'muted small source-info', item.originalName);
                info.title = item.originalName;
                filmText.appendChild(info);
            }
            filmWrap.append(poster, filmText);
            tdFilm.appendChild(filmWrap);

            const tdParams = document.createElement('td');
            tdParams.dataset.label = 'Параметры';
            const paramParts = [];
            if (item.durationSec) paramParts.push(formatDuration(item.durationSec));
            if (item.sizeBytes) paramParts.push(formatBytes(item.sizeBytes));
            if (item.width && item.height) paramParts.push(`${item.width}×${item.height}`);
            tdParams.appendChild(makeEl('span', 'small', paramParts.join(' · ') || '—'));

            const tdStatus = document.createElement('td');
            tdStatus.dataset.label = 'Статус';
            tdStatus.appendChild(makeBadge(statusLabel(item.status), item.status));
            if (item.status === 'queued' || item.status === 'processing') {
                const progressWrap = makeEl('div', 'media-progress');
                const bar = makeEl('div', 'progress-bar');
                const fill = makeEl('div', 'progress-fill');
                fill.style.width = `${Math.max(0, Math.min(100, Number(item.progress) || 0))}%`;
                bar.appendChild(fill);
                progressWrap.appendChild(bar);
                progressWrap.appendChild(makeEl('span', 'muted small', `${Number(item.progress) || 0}%`));
                tdStatus.appendChild(progressWrap);
                if (item.status === 'processing' && item.encodeState) {
                    let encoderText = '';
                    if (item.encodeState === 'ready') encoderText = 'Ожидает кодирования';
                    else if (item.encoderName) encoderText = `Кодирует: ${item.encoderName}`;
                    else encoderText = 'Кодирует: VPS';
                    tdStatus.appendChild(makeEl('div', 'muted small encoder-owner', encoderText));
                }
            }
            if (item.status === 'failed' && item.error) {
                const err = makeEl('div', 'media-error small', item.error);
                err.title = item.error;
                tdStatus.appendChild(err);
            }

            const tdActions = document.createElement('td');
            tdActions.dataset.label = 'Действия';
            const actions = makeEl('div', 'row-actions');
            if (item.status === 'ready') {
                actions.appendChild(
                    makeButton(selectedSet.has(item.id) ? 'Скрыть' : 'Показывать', {
                        action: 'toggle-intro',
                        id: item.id,
                        className: selectedSet.has(item.id)
                            ? 'btn btn-secondary btn-small'
                            : 'btn btn-primary btn-small'
                    })
                );
            }
            if (item.status === 'failed') {
                actions.appendChild(makeButton('Повторить', { action: 'retry', id: item.id }));
            }
            if (item.status === 'queued' || item.status === 'processing') {
                actions.appendChild(
                    makeButton(item.cancelRequested ? 'Отмена…' : 'Отменить загрузку', {
                        action: 'cancel',
                        id: item.id,
                        className: 'btn btn-danger btn-small',
                        disabled: Boolean(item.cancelRequested)
                    })
                );
            } else {
                actions.appendChild(
                    makeButton('Удалить', {
                        action: 'delete',
                        id: item.id,
                        className: 'btn btn-danger btn-small'
                    })
                );
            }
            tdActions.appendChild(actions);

            tr.append(tdFilm, tdParams, tdStatus, tdActions);
            introList.appendChild(tr);
        }
    }

    introList.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const item = (state.intros || []).find((m) => m.id === id);
        if (!item) return;
        const action = btn.dataset.action;
        if (action === 'toggle-intro') {
            const current = Array.isArray(state.settings && state.settings.introMediaIds)
                ? state.settings.introMediaIds.map(Number)
                : state.settings && state.settings.introMediaId
                  ? [Number(state.settings.introMediaId)]
                  : [];
            const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
            try {
                const data = await api('/api/admin/settings', {
                    method: 'PATCH',
                    body: { introMediaIds: next }
                });
                state.settings = data.settings;
                renderIntros();
                showToast(
                    next.includes(id)
                        ? `Заставка «${item.title}» добавлена в показ`
                        : `Заставка «${item.title}» скрыта`,
                    'success'
                );
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось изменить показ заставки');
            }
        } else if (action === 'retry') {
            try {
                await api(`/api/admin/media/${id}/retry`, { method: 'POST' });
                showToast('Видео возвращено в очередь обработки', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось повторить обработку');
            }
        } else if (action === 'cancel') {
            if (!confirm(`Отменить загрузку «${item.title}»? Временные файлы и запись будут удалены.`)) return;
            try {
                const result = await api(`/api/admin/media/${id}/cancel`, { method: 'POST' });
                showToast(
                    result.removed ? 'Загрузка отменена' : 'Отмена загрузки запрошена, останавливаем обработку…',
                    'success'
                );
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось отменить загрузку');
            }
        } else if (action === 'delete') {
            const selectedIds = Array.isArray(state.settings && state.settings.introMediaIds)
                ? state.settings.introMediaIds.map(Number)
                : state.settings && state.settings.introMediaId
                  ? [Number(state.settings.introMediaId)]
                  : [];
            const isSelected = selectedIds.includes(id);
            const message = isSelected
                ? `Удалить видео «${item.title}»? Оно выбрано для показа — выбор будет снят.`
                : `Удалить видео «${item.title}»? Файлы будут удалены с сервера.`;
            if (!confirm(message)) return;
            try {
                await api(`/api/admin/media/${id}`, { method: 'DELETE' });
                showToast('Видео удалено', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось удалить видео');
            }
        }
    });

    introClearBtn.addEventListener('click', async () => {
        if (introClearBtn.disabled) return;
        try {
            const data = await api('/api/admin/settings', {
                method: 'PATCH',
                body: { introMediaIds: [] }
            });
            state.settings = data.settings;
            renderIntros();
            showToast('Заставки перед показом отключены', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось снять выбор');
        }
    });

    async function savePreRollToggle(key, value, message) {
        try {
            const data = await api('/api/admin/settings', {
                method: 'PATCH',
                body: { [key]: value }
            });
            state.settings = data.settings;
            renderIntros();
            renderAds();
            showToast(message, 'success');
        } catch (err) {
            await handleError(err, 'Не удалось сохранить настройку');
            fillSettingsForms();
        }
    }

    [
        [introShuffle, 'shuffleIntros', (v) => (v ? 'Заставки будут перемешиваться при каждом запуске' : 'Заставки идут по порядку')],
        [introOnceDay, 'introsOncePerDay', (v) => (v ? 'Заставки показываются не чаще раза в сутки' : 'Заставки снова показываются перед каждым новым показом')],
        [adShuffle, 'shuffleAds', (v) => (v ? 'Реклама будет перемешиваться при каждом запуске' : 'Реклама идёт по порядку')],
        [adOnceDay, 'adsOncePerDay', (v) => (v ? 'Реклама показывается не чаще раза в сутки' : 'Реклама снова показывается перед каждым новым показом')]
    ].forEach(([input, key, message]) => {
        if (!input) return;
        input.addEventListener('change', () => {
            savePreRollToggle(key, input.checked, message(input.checked));
        });
    });

    // --- Реклама перед показом ---
    function openAdEditModal(item) {
        adEditId.value = String(item.adId);
        adEditTarget.textContent = item.title;
        adEditEmoji.value = item.emoji || '';
        adEditNickname.value = item.nickname || '';
        adEditLink.value = item.linkUrl || '';
        adEditEnabled.checked = Boolean(item.enabled);
        adEditModal.classList.remove('hidden');
        adEditEmoji.focus();
    }

    function closeAdEditModal() {
        adEditModal.classList.add('hidden');
    }

    function renderAds() {
        if (!adsList) return;
        const settings = state.settings || {};
        if (adShuffle) adShuffle.checked = Boolean(settings.shuffleAds);
        if (adOnceDay) adOnceDay.checked = Boolean(settings.adsOncePerDay);
        const items = state.ads || [];
        const selected = items.filter((item) => item.enabled && item.status === 'ready');
        adsSelectedLabel.textContent = selected.length
            ? `В показе: ${selected.length} из ${items.length}`
            : 'Реклама перед показом не выбрана';
        adsList.textContent = '';
        if (!items.length) {
            adsList.appendChild(emptyRow(4, 'Рекламные ролики ещё не загружены.'));
            return;
        }
        items.forEach((item, index) => {
            const tr = document.createElement('tr');
            tr.dataset.adId = String(item.adId);
            tr.dataset.mediaId = String(item.id);

            const tdFilm = document.createElement('td');
            tdFilm.dataset.label = 'Реклама';
            const filmWrap = makeEl('div', 'media-film');
            const poster = makeEl('div', 'media-poster');
            if (item.posterUrl) {
                const img = document.createElement('img');
                img.src = assetUrl(item.posterUrl);
                img.alt = '';
                img.loading = 'lazy';
                poster.appendChild(img);
            } else {
                poster.textContent = 'ИТД';
            }
            const filmText = makeEl('div', 'media-film-text');
            const titleLine = makeEl('div', 'intro-title-line');
            titleLine.appendChild(makeEl('strong', '', item.title));
            if (item.enabled && item.status === 'ready') {
                titleLine.appendChild(makeEl('span', 'badge badge-live', 'В показе'));
            }
            if (item.remotePriority) {
                titleLine.appendChild(makeEl('span', 'badge badge-scheduled', 'ПК в приоритете'));
            }
            filmText.appendChild(titleLine);
            const metaParts = [];
            if (item.emoji) metaParts.push(item.emoji);
            if (item.nickname) metaParts.push(item.nickname);
            if (item.linkUrl) metaParts.push(item.linkUrl);
            if (metaParts.length) {
                const meta = makeEl('span', 'muted small source-info', metaParts.join(' · '));
                meta.title = metaParts.join(' · ');
                filmText.appendChild(meta);
            }
            if (item.originalName) {
                const info = makeEl('span', 'muted small source-info', item.originalName);
                info.title = item.originalName;
                filmText.appendChild(info);
            }
            filmWrap.append(poster, filmText);
            tdFilm.appendChild(filmWrap);

            const tdShow = document.createElement('td');
            tdShow.dataset.label = 'Показ';
            const toggleLabel = makeEl('label', 'checkbox-field ad-toggle-field');
            const toggle = document.createElement('input');
            toggle.type = 'checkbox';
            toggle.checked = Boolean(item.enabled);
            toggle.dataset.action = 'toggle-ad';
            toggle.dataset.id = String(item.adId);
            toggleLabel.append(toggle, makeEl('span', '', 'Показывать'));
            tdShow.appendChild(toggleLabel);
            const orderLine = makeEl('div', 'ad-order-line');
            orderLine.appendChild(makeEl('span', 'muted small', `Порядок: ${index + 1}`));
            orderLine.appendChild(
                makeButton('↑', {
                    action: 'ad-up',
                    id: item.adId,
                    className: 'btn btn-ghost btn-small',
                    disabled: index === 0,
                    title: 'Выше'
                })
            );
            orderLine.appendChild(
                makeButton('↓', {
                    action: 'ad-down',
                    id: item.adId,
                    className: 'btn btn-ghost btn-small',
                    disabled: index === items.length - 1,
                    title: 'Ниже'
                })
            );
            tdShow.appendChild(orderLine);

            const tdStatus = document.createElement('td');
            tdStatus.dataset.label = 'Статус';
            tdStatus.appendChild(makeBadge(statusLabel(item.status), item.status));
            if (item.status === 'queued' || item.status === 'processing') {
                const progressWrap = makeEl('div', 'media-progress');
                const bar = makeEl('div', 'progress-bar');
                const fill = makeEl('div', 'progress-fill');
                fill.style.width = `${Math.max(0, Math.min(100, Number(item.progress) || 0))}%`;
                bar.appendChild(fill);
                progressWrap.appendChild(bar);
                progressWrap.appendChild(makeEl('span', 'muted small', `${Number(item.progress) || 0}%`));
                tdStatus.appendChild(progressWrap);
                if (item.status === 'processing' && item.encodeState) {
                    let encoderText = '';
                    if (item.encodeState === 'ready') encoderText = 'Ожидает кодирования';
                    else if (item.encoderName) encoderText = `Кодирует: ${item.encoderName}`;
                    else encoderText = 'Кодирует: VPS';
                    tdStatus.appendChild(makeEl('div', 'muted small encoder-owner', encoderText));
                }
            }
            if (item.status === 'failed' && item.error) {
                const err = makeEl('div', 'media-error small', item.error);
                err.title = item.error;
                tdStatus.appendChild(err);
            }

            const tdActions = document.createElement('td');
            tdActions.dataset.label = 'Действия';
            const actions = makeEl('div', 'row-actions');
            actions.appendChild(
                makeButton('Изменить', {
                    action: 'ad-edit',
                    id: item.adId,
                    className: 'btn btn-secondary btn-small'
                })
            );
            if (item.status === 'failed') {
                actions.appendChild(makeButton('Повторить', { action: 'retry', id: item.id }));
            }
            if (item.status === 'queued' || item.status === 'processing') {
                actions.appendChild(
                    makeButton(item.cancelRequested ? 'Отмена…' : 'Отменить загрузку', {
                        action: 'cancel',
                        id: item.id,
                        className: 'btn btn-danger btn-small',
                        disabled: Boolean(item.cancelRequested)
                    })
                );
            } else {
                actions.appendChild(
                    makeButton('Удалить', {
                        action: 'delete',
                        id: item.id,
                        className: 'btn btn-danger btn-small'
                    })
                );
            }
            tdActions.appendChild(actions);

            tr.append(tdFilm, tdShow, tdStatus, tdActions);
            adsList.appendChild(tr);
        });
    }

    async function moveAd(adId, direction) {
        const items = (state.ads || []).slice();
        const index = items.findIndex((item) => item.adId === adId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= items.length) return;
        const tmp = items[index];
        items[index] = items[target];
        items[target] = tmp;
        try {
            const data = await api('/api/admin/ads/order', {
                method: 'PATCH',
                body: { ids: items.map((item) => item.adId) }
            });
            if (state) state.ads = data.ads || items;
            renderAds();
            showToast('Порядок рекламы сохранён', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось изменить порядок рекламы');
        }
    }

    adsList.addEventListener('change', async (e) => {
        const input = e.target.closest('input[data-action="toggle-ad"]');
        if (!input) return;
        const adId = Number(input.dataset.id);
        try {
            const data = await api(`/api/admin/ads/${adId}`, {
                method: 'PATCH',
                body: { enabled: input.checked }
            });
            if (state) state.ads = data.ads || state.ads;
            renderAds();
            showToast(input.checked ? 'Реклама включена в показ' : 'Реклама скрыта', 'success');
            refreshState();
        } catch (err) {
            input.checked = !input.checked;
            await handleError(err, 'Не удалось изменить показ рекламы');
        }
    });

    adsList.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'ad-up' || action === 'ad-down') {
            await moveAd(Number(btn.dataset.id), action === 'ad-up' ? -1 : 1);
            return;
        }
        const id = Number(btn.dataset.id);
        const itemByMedia = (state.ads || []).find((m) => m.id === id);
        const itemByAd = (state.ads || []).find((m) => m.adId === id);
        const item = action === 'ad-edit' ? itemByAd : itemByMedia;
        if (!item) return;
        if (action === 'ad-edit') {
            openAdEditModal(item);
        } else if (action === 'retry') {
            try {
                await api(`/api/admin/media/${id}/retry`, { method: 'POST' });
                showToast('Реклама возвращена в очередь обработки', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось повторить обработку');
            }
        } else if (action === 'cancel') {
            if (!confirm(`Отменить загрузку «${item.title}»? Временные файлы и запись будут удалены.`)) return;
            try {
                const result = await api(`/api/admin/media/${id}/cancel`, { method: 'POST' });
                showToast(
                    result.removed ? 'Загрузка отменена' : 'Отмена загрузки запрошена, останавливаем обработку…',
                    'success'
                );
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось отменить загрузку');
            }
        } else if (action === 'delete') {
            if (!confirm(`Удалить рекламу «${item.title}»? Файлы будут удалены с сервера.`)) return;
            try {
                await api(`/api/admin/media/${id}`, { method: 'DELETE' });
                showToast('Реклама удалена', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось удалить рекламу');
            }
        }
    });

    function closeAdEditOnBackdrop(e) {
        if (e.target === adEditModal) closeAdEditModal();
    }
    adEditModal.addEventListener('click', closeAdEditOnBackdrop);
    adEditModalClose.addEventListener('click', closeAdEditModal);
    adEditCancel.addEventListener('click', closeAdEditModal);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !adEditModal.classList.contains('hidden')) closeAdEditModal();
    });
    adEditForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const adId = Number(adEditId.value);
        try {
            const data = await api(`/api/admin/ads/${adId}`, {
                method: 'PATCH',
                body: {
                    emoji: adEditEmoji.value.trim(),
                    nickname: adEditNickname.value.trim(),
                    linkUrl: adEditLink.value.trim(),
                    enabled: adEditEnabled.checked
                }
            });
            if (state) state.ads = data.ads || state.ads;
            closeAdEditModal();
            renderAds();
            showToast('Реклама сохранена', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось сохранить рекламу');
        }
    });

    // --- Медиатека ---
    const SOURCE_LABELS = {
        upload: 'Файл',
        youtube: 'YouTube',
        vk: 'ВК',
        rutube: 'Rutube',
        alloha: 'Alloha',
        iframe: 'Iframe'
    };

    function mediaSourceLabel(item) {
        return SOURCE_LABELS[item.sourceType] || 'Источник';
    }

    function renderMedia() {
        mediaList.textContent = '';
        const items = state.media || [];
        mediaCount.textContent = `${items.length} шт.`;
        if (!items.length) {
            mediaList.appendChild(emptyRow(5, 'Медиатека пуста. Загрузите видеофайл или добавьте ссылку на видео.'));
            return;
        }
        for (const item of items) {
            const tr = document.createElement('tr');
            tr.dataset.mediaId = String(item.id);

            const tdFilm = document.createElement('td');
            tdFilm.dataset.label = 'Фильм';
            const filmWrap = makeEl('div', 'media-film');
            const poster = makeEl('div', 'media-poster');
            if (item.posterUrl) {
                const img = document.createElement('img');
                img.src = assetUrl(item.posterUrl);
                img.alt = '';
                img.loading = 'lazy';
                poster.appendChild(img);
            } else {
                poster.textContent = 'ИТД';
            }
            const filmText = makeEl('div', 'media-film-text');
            const titleLine = makeEl('div', 'intro-title-line');
            titleLine.appendChild(makeEl('strong', '', item.title));
            if (item.remotePriority) {
                titleLine.appendChild(makeEl('span', 'badge badge-scheduled', 'ПК в приоритете'));
            }
            filmText.appendChild(titleLine);
            if (item.genre) filmText.appendChild(makeEl('span', 'muted small', item.genre));
            if (item.description) {
                const desc = makeEl('span', 'muted small media-desc', item.description);
                desc.title = item.description;
                filmText.appendChild(desc);
            }
            filmWrap.append(poster, filmText);
            tdFilm.appendChild(filmWrap);

            const tdSource = document.createElement('td');
            tdSource.dataset.label = 'Источник';
            tdSource.appendChild(makeEl('span', 'badge badge-source', mediaSourceLabel(item)));
            let sourceInfo = item.originalName;
            if (item.sourceType !== 'upload') {
                sourceInfo = item.external && item.external.playerUrl ? item.external.playerUrl : item.sourceUrl;
            }
            if (sourceInfo) {
                const info = makeEl('div', 'source-info muted small', sourceInfo);
                info.title = sourceInfo;
                tdSource.appendChild(info);
            }
            if (item.external) {
                tdSource.appendChild(
                    makeEl('div', 'muted small', 'Ручной запуск · без синхронизации и автозавершения')
                );
            }

            const tdParams = document.createElement('td');
            tdParams.dataset.label = 'Параметры';
            const paramParts = [];
            if (item.external) paramParts.push('Вручную');
            if (item.durationSec) paramParts.push(formatDuration(item.durationSec));
            if (item.sizeBytes) paramParts.push(formatBytes(item.sizeBytes));
            if (item.width && item.height) paramParts.push(`${item.width}×${item.height}`);
            tdParams.appendChild(makeEl('span', 'small', paramParts.join(' · ') || '—'));

            const tdStatus = document.createElement('td');
            tdStatus.dataset.label = 'Статус';
            tdStatus.appendChild(makeBadge(statusLabel(item.status), item.status));
            if (item.status === 'queued' || item.status === 'processing') {
                const progressWrap = makeEl('div', 'media-progress');
                const bar = makeEl('div', 'progress-bar');
                const fill = makeEl('div', 'progress-fill');
                fill.style.width = `${Math.max(0, Math.min(100, Number(item.progress) || 0))}%`;
                bar.appendChild(fill);
                progressWrap.appendChild(bar);
                progressWrap.appendChild(makeEl('span', 'muted small', `${Number(item.progress) || 0}%`));
                tdStatus.appendChild(progressWrap);
                if (item.status === 'processing' && item.encodeState) {
                    let encoderText = '';
                    if (item.encodeState === 'ready') encoderText = 'Ожидает кодирования';
                    else if (item.encoderName) encoderText = `Кодирует: ${item.encoderName}`;
                    else encoderText = 'Кодирует: VPS';
                    tdStatus.appendChild(makeEl('div', 'muted small encoder-owner', encoderText));
                }
            }
            if (item.status === 'failed' && item.error) {
                const err = makeEl('div', 'media-error small', item.error);
                err.title = item.error;
                tdStatus.appendChild(err);
            }

            const tdActions = document.createElement('td');
            tdActions.dataset.label = 'Действия';
            const actions = makeEl('div', 'row-actions');
            if (item.status === 'ready') {
                actions.appendChild(makeButton('В эфир', { action: 'play', id: item.id, className: 'btn btn-primary btn-small' }));
            }
            if (item.external && item.external.playerUrl) {
                actions.appendChild(makeButton('Проверить', { action: 'preview', id: item.id }));
            }
            actions.appendChild(makeButton('Изменить', { action: 'edit', id: item.id }));
            if (item.status === 'failed') {
                actions.appendChild(makeButton('Повторить', { action: 'retry', id: item.id }));
            }
            if (item.status === 'queued' || item.status === 'processing') {
                actions.appendChild(
                    makeButton(item.cancelRequested ? 'Отмена…' : 'Отменить загрузку', {
                        action: 'cancel',
                        id: item.id,
                        className: 'btn btn-danger btn-small',
                        disabled: Boolean(item.cancelRequested)
                    })
                );
            } else {
                actions.appendChild(
                    makeButton('Удалить', {
                        action: 'delete',
                        id: item.id,
                        className: 'btn btn-danger btn-small'
                    })
                );
            }
            tdActions.appendChild(actions);

            tr.append(tdFilm, tdSource, tdParams, tdStatus, tdActions);
            mediaList.appendChild(tr);
        }
    }

    mediaList.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const item = state.media.find((m) => m.id === id);
        if (!item) return;
        const action = btn.dataset.action;
        if (action === 'play') {
            if (state.playback && state.playback.active) {
                if (!confirm('Сейчас идёт другой показ. Заменить его выбранным фильмом?')) return;
            }
            try {
                const data = await api('/api/admin/playback/start', { method: 'POST', body: { mediaId: id } });
                state.playback = data.playback;
                renderPlayback();
                renderScreenings();
                showToast(`Фильм «${item.title}» запущен`, 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось запустить фильм');
            }
        } else if (action === 'preview') {
            if (item.external && item.external.playerUrl) {
                window.open(item.external.playerUrl, '_blank', 'noopener,noreferrer');
            }
        } else if (action === 'edit') {
            openEditModal(item);
        } else if (action === 'retry') {
            try {
                await api(`/api/admin/media/${id}/retry`, { method: 'POST' });
                showToast('Фильм возвращён в очередь обработки', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось повторить обработку');
            }
        } else if (action === 'cancel') {
            if (!confirm(`Отменить загрузку «${item.title}»? Временные файлы и запись будут удалены.`)) return;
            try {
                const result = await api(`/api/admin/media/${id}/cancel`, { method: 'POST' });
                showToast(
                    result.removed ? 'Загрузка отменена' : 'Отмена загрузки запрошена, останавливаем обработку…',
                    'success'
                );
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось отменить загрузку');
            }
        } else if (action === 'delete') {
            if (!confirm(`Удалить фильм «${item.title}» и все его сеансы? Файлы будут удалены с сервера.`)) return;
            try {
                await api(`/api/admin/media/${id}`, { method: 'DELETE' });
                showToast('Фильм удалён', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось удалить фильм');
            }
        }
    });

    function openEditModal(item) {
        editId.value = String(item.id);
        editTitle.value = item.title || '';
        editGenre.value = item.genre || '';
        editDescription.value = item.description || '';
        editModal.classList.remove('hidden');
        editTitle.focus();
    }

    function closeEditModal() {
        editModal.classList.add('hidden');
    }

    editModal.addEventListener('click', (e) => {
        if (e.target === editModal) closeEditModal();
    });
    $('#edit-modal-close').addEventListener('click', closeEditModal);
    $('#edit-cancel').addEventListener('click', closeEditModal);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !editModal.classList.contains('hidden')) closeEditModal();
    });

    editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = Number(editId.value);
        const title = editTitle.value.trim();
        if (!title) {
            showToast('Введите название фильма', 'error');
            return;
        }
        try {
            await api(`/api/admin/media/${id}`, {
                method: 'PATCH',
                body: { title, genre: editGenre.value.trim(), description: editDescription.value.trim() }
            });
            closeEditModal();
            showToast('Данные фильма сохранены', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось сохранить изменения');
        }
    });

    function cancelActiveUpload() {
        if (!activeUploadXhr && !activeUploadId) return false;
        uploadCancelled = true;
        if (activeUploadXhr) {
            try {
                activeUploadXhr.abort();
            } catch {
                // ignore
            }
        }
        return true;
    }

    async function uploadFileChunked(file, fields, ui) {
        uploadCancelled = false;
        let uploadId = null;
        try {
            const init = await api('/api/admin/media/upload/init', {
                method: 'POST',
                body: { name: file.name, size: file.size, ...fields }
            });
            uploadId = init.uploadId;
            activeUploadId = uploadId;
            const chunkSize = init.chunkSize;
            let uploaded = 0;
            for (let index = 0; index < init.totalChunks; index += 1) {
                if (uploadCancelled) throw new UploadCancelledError();
                const start = index * chunkSize;
                const end = Math.min(file.size, start + chunkSize);
                const blob = file.slice(start, end);
                let attempt = 0;
                while (true) {
                    if (uploadCancelled) throw new UploadCancelledError();
                    try {
                        await sendUploadChunk(uploadId, index, blob, (loaded) => {
                            if (uploadCancelled) return;
                            const percent = Math.min(100, Math.round(((uploaded + loaded) / file.size) * 100));
                            ui.setProgress(percent, `Загрузка файла: ${percent}%`);
                        });
                        break;
                    } catch (err) {
                        if (err && err.cancelled) throw err;
                        attempt += 1;
                        if (attempt >= 3 || uploadCancelled) throw err;
                        ui.setText(`Сбой загрузки части ${index + 1}. Повторная попытка ${attempt} из 2…`);
                        await delay(1000 * attempt);
                    }
                }
                uploaded = end;
                const percent = Math.min(100, Math.round((uploaded / file.size) * 100));
                ui.setProgress(percent, `Загрузка файла: ${percent}%`);
            }
            if (uploadCancelled) throw new UploadCancelledError();
            ui.cancelBtn.disabled = true;
            ui.setText('Файл загружен. Сервер ставит видео в очередь обработки…');
            await api(`/api/admin/media/upload/${uploadId}/complete`, { method: 'POST' });
            activeUploadId = null;
            return true;
        } catch (err) {
            if (uploadId) {
                try {
                    await api(`/api/admin/media/upload/${uploadId}`, { method: 'DELETE' });
                } catch {
                    // ignore cleanup errors
                }
            }
            throw err;
        } finally {
            activeUploadId = null;
            activeUploadXhr = null;
            uploadCancelled = false;
        }
    }

    uploadCancelBtn.addEventListener('click', () => {
        if (!cancelActiveUpload()) return;
        uploadCancelBtn.disabled = true;
        uploadProgressText.textContent = 'Отмена загрузки…';
    });

    introCancelBtn.addEventListener('click', () => {
        if (!cancelActiveUpload()) return;
        introCancelBtn.disabled = true;
        introProgressText.textContent = 'Отмена загрузки…';
    });

    adCancelBtn.addEventListener('click', () => {
        if (!cancelActiveUpload()) return;
        adCancelBtn.disabled = true;
        adProgressText.textContent = 'Отмена загрузки…';
    });

    uploadForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (uploadBtn.disabled) return;
        if (activeUploadXhr || activeUploadId) {
            showToast('Дождитесь окончания текущей загрузки', 'error');
            return;
        }
        const file = uploadFile.files && uploadFile.files[0];
        if (!file) {
            showToast('Выберите видеофайл', 'error');
            return;
        }
        const fields = {
            kind: 'movie',
            title: uploadTitle.value.trim(),
            genre: uploadGenre.value.trim(),
            description: uploadDescription.value.trim(),
            remotePriority: Boolean(uploadRemotePriority && uploadRemotePriority.checked)
        };

        uploadBtn.disabled = true;
        uploadCancelBtn.disabled = false;
        uploadProgress.classList.remove('hidden');
        uploadBar.style.width = '0%';
        uploadProgressText.textContent = 'Загрузка файла: 0%';

        const ui = {
            cancelBtn: uploadCancelBtn,
            setText(text) {
                uploadProgressText.textContent = text;
            },
            setProgress(percent, text) {
                uploadBar.style.width = `${percent}%`;
                uploadProgressText.textContent = text;
            }
        };
        try {
            await uploadFileChunked(file, fields, ui);
            uploadForm.reset();
            uploadProgress.classList.add('hidden');
            uploadCancelBtn.disabled = false;
            showToast('Видео загружено и добавлено в очередь обработки', 'success');
            refreshState();
        } catch (err) {
            uploadCancelBtn.disabled = false;
            uploadProgress.classList.add('hidden');
            uploadBar.style.width = '0%';
            if (err && err.cancelled) {
                uploadProgressText.textContent = 'Загрузка файла отменена';
                showToast('Загрузка файла отменена', 'info');
            } else {
                const message = (err && err.message) || 'Не удалось загрузить файл';
                uploadProgressText.textContent = message;
                await handleError(err, 'Не удалось загрузить файл');
            }
        } finally {
            uploadBtn.disabled = false;
        }
    });

    introForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (introBtn.disabled) return;
        if (activeUploadXhr || activeUploadId) {
            showToast('Дождитесь окончания текущей загрузки', 'error');
            return;
        }
        const file = introFile.files && introFile.files[0];
        if (!file) {
            showToast('Выберите видеофайл для показа перед фильмом', 'error');
            return;
        }
        const fields = {
            kind: 'intro',
            title: introTitle.value.trim(),
            remotePriority: Boolean(introRemotePriority && introRemotePriority.checked)
        };

        introBtn.disabled = true;
        introCancelBtn.disabled = false;
        introProgress.classList.remove('hidden');
        introBar.style.width = '0%';
        introProgressText.textContent = 'Загрузка файла: 0%';

        const ui = {
            cancelBtn: introCancelBtn,
            setText(text) {
                introProgressText.textContent = text;
            },
            setProgress(percent, text) {
                introBar.style.width = `${percent}%`;
                introProgressText.textContent = text;
            }
        };
        try {
            await uploadFileChunked(file, fields, ui);
            introForm.reset();
            introProgress.classList.add('hidden');
            introCancelBtn.disabled = false;
            showToast('Видео перед показом загружено и добавлено в очередь обработки', 'success');
            refreshState();
        } catch (err) {
            introCancelBtn.disabled = false;
            introProgress.classList.add('hidden');
            introBar.style.width = '0%';
            if (err && err.cancelled) {
                introProgressText.textContent = 'Загрузка видео отменена';
                showToast('Загрузка видео отменена', 'info');
            } else {
                const message = (err && err.message) || 'Не удалось загрузить видео';
                introProgressText.textContent = message;
                await handleError(err, 'Не удалось загрузить видео');
            }
        } finally {
            introBtn.disabled = false;
        }
    });

    adForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (adBtn.disabled) return;
        if (activeUploadXhr || activeUploadId) {
            showToast('Дождитесь окончания текущей загрузки', 'error');
            return;
        }
        const file = adFile.files && adFile.files[0];
        if (!file) {
            showToast('Выберите видеофайл рекламы', 'error');
            return;
        }
        const fields = {
            kind: 'ad',
            title: adTitle.value.trim(),
            emoji: adEmoji.value.trim(),
            nickname: adNickname.value.trim(),
            linkUrl: adLink.value.trim(),
            remotePriority: Boolean(adRemotePriority && adRemotePriority.checked)
        };

        adBtn.disabled = true;
        adCancelBtn.disabled = false;
        adProgress.classList.remove('hidden');
        adBar.style.width = '0%';
        adProgressText.textContent = 'Загрузка файла: 0%';

        const ui = {
            cancelBtn: adCancelBtn,
            setText(text) {
                adProgressText.textContent = text;
            },
            setProgress(percent, text) {
                adBar.style.width = `${percent}%`;
                adProgressText.textContent = text;
            }
        };
        try {
            await uploadFileChunked(file, fields, ui);
            adForm.reset();
            adProgress.classList.add('hidden');
            adCancelBtn.disabled = false;
            showToast('Реклама загружена и добавлена в очередь обработки', 'success');
            refreshState();
        } catch (err) {
            adCancelBtn.disabled = false;
            adProgress.classList.add('hidden');
            adBar.style.width = '0%';
            if (err && err.cancelled) {
                adProgressText.textContent = 'Загрузка рекламы отменена';
                showToast('Загрузка рекламы отменена', 'info');
            } else {
                const message = (err && err.message) || 'Не удалось загрузить рекламу';
                adProgressText.textContent = message;
                await handleError(err, 'Не удалось загрузить рекламу');
            }
        } finally {
            adBtn.disabled = false;
        }
    });

    youtubeForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const url = ytUrl.value.trim();
        if (!url) {
            showToast('Вставьте ссылку на видео или код вставки плеера', 'error');
            return;
        }
        youtubeBtn.disabled = true;
        try {
            const data = await api('/api/admin/media/link', {
                method: 'POST',
                body: {
                    url,
                    title: ytTitle.value.trim(),
                    genre: ytGenre.value.trim(),
                    description: ytDescription.value.trim()
                }
            });
            youtubeForm.reset();
            const type = data && data.sourceType;
            if (type === 'alloha' || type === 'iframe') {
                showToast('Внешний плеер добавлен. Запуск — только вручную из раздела «Эфир»', 'success', 6500);
            } else {
                showToast('Видео добавлено в очередь: сервер скачает и обработает его', 'success');
            }
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось добавить видео');
        } finally {
            youtubeBtn.disabled = false;
        }
    });

    // --- Афиша без фильма ---
    function currentAfishaItem() {
        const id = afishaId.value ? Number(afishaId.value) : null;
        if (!id || !state) return null;
        return (state.afishaPosters || []).find((item) => item.id === id) || null;
    }

    function showAfishaPreview(url, emptyText = 'Картинка не выбрана.') {
        setImagePreview({
            img: afishaImagePreviewImg,
            wrap: afishaImagePreview,
            empty: afishaImageEmpty,
            url,
            emptyText
        });
    }

    function resetAfishaForm() {
        afishaId.value = '';
        afishaFormTitle.textContent = 'Новая запись в афише';
        afishaSubmit.textContent = 'Добавить в афишу';
        afishaCancelEdit.classList.add('hidden');
        afishaForm.reset();
        pendingAfishaFile = null;
        releaseObjectUrl('afisha');
        showAfishaPreview('');
    }

    function startAfishaEdit(item) {
        afishaId.value = String(item.id);
        afishaFormTitle.textContent = 'Редактировать запись афиши';
        afishaSubmit.textContent = 'Сохранить изменения';
        afishaCancelEdit.classList.remove('hidden');
        afishaTitle.value = item.title || '';
        afishaDescription.value = item.description || '';
        afishaImage.value = '';
        pendingAfishaFile = null;
        releaseObjectUrl('afisha');
        showAfishaPreview(item.imageUrl, 'Картинка не загружена.');
        afishaForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
        afishaTitle.focus();
    }

    function renderAfishaPosters() {
        if (!afishaList) return;
        const items = (state && state.afishaPosters) || [];
        afishaCount.textContent = items.length ? `${items.length} шт.` : '';
        afishaList.textContent = '';
        if (afishaId.value && !items.some((item) => item.id === Number(afishaId.value))) {
            resetAfishaForm();
        }
        if (!items.length) {
            afishaList.appendChild(
                makeEl('div', 'empty-state empty-state-small', 'Записей афиши пока нет. Добавьте первую запись с картинкой.')
            );
            return;
        }
        for (const item of items) {
            const card = makeEl('article', 'afisha-admin-item');
            const preview = makeEl('div', 'afisha-admin-preview');
            if (item.imageUrl) {
                const img = document.createElement('img');
                img.src = assetUrl(item.imageUrl);
                img.alt = `Афиша: ${item.title}`;
                img.loading = 'lazy';
                preview.appendChild(img);
            } else {
                preview.appendChild(makeEl('div', 'poster-placeholder', 'ИТД'));
            }
            const body = makeEl('div', 'afisha-admin-body');
            body.appendChild(makeEl('h3', '', item.title));
            if (item.description) body.appendChild(makeEl('p', 'muted', item.description));
            const actions = makeEl('div', 'row-actions');
            actions.appendChild(
                makeButton('Редактировать', { action: 'edit', id: item.id, className: 'btn btn-secondary btn-small' })
            );
            actions.appendChild(
                makeButton('Удалить', { action: 'delete', id: item.id, className: 'btn btn-danger btn-small' })
            );
            body.appendChild(actions);
            card.append(preview, body);
            afishaList.appendChild(card);
        }
    }

    function applyAfishaFile(file) {
        pendingAfishaFile = file || null;
        releaseObjectUrl('afisha');
        if (file) {
            afishaObjectUrl = URL.createObjectURL(file);
            showAfishaPreview(afishaObjectUrl);
            return;
        }
        const editing = currentAfishaItem();
        showAfishaPreview(editing ? editing.imageUrl : '', editing ? 'Картинка не загружена.' : 'Картинка не выбрана.');
    }

    afishaImage.addEventListener('change', () => {
        const file = afishaImage.files && afishaImage.files[0];
        applyAfishaFile(file || null);
    });

    enableImagePaste(afishaImage, { onFile: applyAfishaFile });
    enableImagePaste(screeningPosterFile, { onFile: applyScreeningPosterFile });

    afishaCancelEdit.addEventListener('click', resetAfishaForm);

    afishaList.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn || !state) return;
        const id = Number(btn.dataset.id);
        const item = (state.afishaPosters || []).find((poster) => poster.id === id);
        if (!item) return;
        if (btn.dataset.action === 'edit') {
            startAfishaEdit(item);
            return;
        }
        if (btn.dataset.action === 'delete') {
            if (!confirm(`Удалить «${item.title}» из афиши? Картинка тоже будет удалена.`)) return;
            try {
                await api(`/api/admin/afisha-posters/${id}`, { method: 'DELETE' });
                if (Number(afishaId.value) === id) resetAfishaForm();
                showToast('Запись удалена из афиши', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось удалить запись афиши');
            }
        }
    });

    afishaForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (afishaSubmitting) return;
        const title = afishaTitle.value.trim();
        const description = afishaDescription.value.trim();
        const file = pendingAfishaFile || (afishaImage.files && afishaImage.files[0]) || null;
        const editIdValue = afishaId.value ? Number(afishaId.value) : null;
        if (!title) {
            showToast('Укажите название для афиши', 'error');
            return;
        }
        if (!editIdValue && !file) {
            showToast('Выберите картинку для афиши', 'error');
            return;
        }
        const body = new FormData();
        body.append('title', title);
        body.append('description', description);
        if (file) body.append('image', file);
        afishaSubmitting = true;
        afishaSubmit.disabled = true;
        try {
            await api(editIdValue ? `/api/admin/afisha-posters/${editIdValue}` : '/api/admin/afisha-posters', {
                method: editIdValue ? 'PATCH' : 'POST',
                body
            });
            showToast(editIdValue ? 'Запись афиши обновлена' : 'Запись добавлена в афишу', 'success');
            resetAfishaForm();
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось сохранить запись афиши');
        } finally {
            afishaSubmitting = false;
            afishaSubmit.disabled = false;
        }
    });

    // --- Расписание ---
    function editingScreeningItem() {
        const id = screeningId.value ? Number(screeningId.value) : null;
        if (!id || !state) return null;
        return (state.screenings || []).find((item) => item.id === id) || null;
    }

    function showScreeningPosterPreview(url, emptyText) {
        setImagePreview({
            img: screeningPosterImage,
            wrap: screeningPosterPreview,
            empty: screeningPosterEmpty,
            url,
            emptyText
        });
    }

    function resetScreeningPosterUi() {
        screeningRemovePoster = false;
        pendingScreeningPosterFile = null;
        screeningPosterFile.value = '';
        releaseObjectUrl('screening');
        const item = editingScreeningItem();
        if (item && item.customPosterUrl) {
            showScreeningPosterPreview(item.customPosterUrl, '');
            screeningPosterRemove.classList.remove('hidden');
        } else {
            showScreeningPosterPreview('', 'Своя картинка не загружена.');
            screeningPosterRemove.classList.add('hidden');
        }
    }

    function applyScreeningPosterFile(file) {
        pendingScreeningPosterFile = file || null;
        releaseObjectUrl('screening');
        screeningRemovePoster = false;
        if (file) {
            screeningPosterObjectUrl = URL.createObjectURL(file);
            showScreeningPosterPreview(screeningPosterObjectUrl, '');
            screeningPosterRemove.classList.add('hidden');
            return;
        }
        const item = editingScreeningItem();
        if (item && item.customPosterUrl) {
            showScreeningPosterPreview(item.customPosterUrl, '');
            screeningPosterRemove.classList.remove('hidden');
        } else {
            showScreeningPosterPreview('', 'Своя картинка не загружена.');
            screeningPosterRemove.classList.add('hidden');
        }
    }

    screeningPosterFile.addEventListener('change', () => {
        const file = screeningPosterFile.files && screeningPosterFile.files[0];
        applyScreeningPosterFile(file || null);
    });

    screeningPosterRemove.addEventListener('click', () => {
        screeningRemovePoster = true;
        pendingScreeningPosterFile = null;
        screeningPosterFile.value = '';
        releaseObjectUrl('screening');
        showScreeningPosterPreview('', 'Своя картинка будет удалена после сохранения.');
        screeningPosterRemove.classList.add('hidden');
    });

    function fillScreeningMediaOptions() {
        const select = screeningMedia;
        const previous = select.value;
        select.textContent = '';
        const noMedia = document.createElement('option');
        noMedia.value = '';
        noMedia.textContent = 'Без фильма (запись в афише)';
        select.appendChild(noMedia);
        const ready = state.media.filter(isScheduleMedia);
        const editIdValue = screeningId.value ? Number(screeningId.value) : null;
        if (editIdValue) {
            const editing = state.screenings.find((s) => s.id === editIdValue);
            if (editing && editing.mediaId && !ready.some((m) => m.id === editing.mediaId)) {
                const media = state.media.find((m) => m.id === editing.mediaId);
                if (media) ready.push(media);
            }
        }
        for (const item of ready) {
            const option = document.createElement('option');
            option.value = String(item.id);
            option.textContent = `${item.title} · ${formatDuration(item.durationSec)}`;
            select.appendChild(option);
        }
        select.disabled = false;
        if (Array.from(select.options).some((option) => option.value === previous)) {
            select.value = previous;
        } else if (editIdValue) {
            const editing = state.screenings.find((s) => s.id === editIdValue);
            select.value = editing && editing.mediaId ? String(editing.mediaId) : '';
        } else {
            select.value = '';
        }
        updateScreeningAutoState();
    }

    function updateScreeningAutoState() {
        const hasMedia = Boolean(screeningMedia.value);
        if (!hasMedia) {
            screeningAuto.checked = false;
            screeningAuto.disabled = true;
        } else {
            const wasDisabled = screeningAuto.disabled;
            screeningAuto.disabled = false;
            if (wasDisabled) screeningAuto.checked = Boolean(screeningAutoDefault);
        }
    }

    // --- Полоска расписания на день ---
    const TIMELINE_LANE_HEIGHT = 38;
    const TIMELINE_LANE_GAP = 6;
    const TIMELINE_LANE_STEP = TIMELINE_LANE_HEIGHT + TIMELINE_LANE_GAP;
    const TIMELINE_TRACK_PAD = 8;

    function timelineTodayKey() {
        const tz = (state && state.settings && state.settings.timezone) || 'Europe/Moscow';
        return formatDateKey(Date.now(), tz);
    }

    function hideTimelineTooltip() {
        if (activeTimelineBar) {
            activeTimelineBar.classList.remove('is-active');
            activeTimelineBar = null;
        }
        if (!timelineTooltip) return;
        timelineTooltip.classList.add('hidden');
        timelineTooltip.textContent = '';
    }

    function positionTimelineTooltip(bar) {
        if (!timelineTooltip) return;
        const rect = bar.getBoundingClientRect();
        const tipRect = timelineTooltip.getBoundingClientRect();
        const margin = 8;
        let left = rect.left + rect.width / 2 - tipRect.width / 2;
        left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));
        let top = rect.top - tipRect.height - 10;
        if (top < margin) top = rect.bottom + 10;
        top = Math.max(margin, Math.min(top, window.innerHeight - tipRect.height - margin));
        timelineTooltip.style.left = `${Math.round(left)}px`;
        timelineTooltip.style.top = `${Math.round(top)}px`;
    }

    function showTimelineTooltip(bar, item) {
        if (!timelineTooltip || !item) return;
        if (activeTimelineBar && activeTimelineBar !== bar) activeTimelineBar.classList.remove('is-active');
        activeTimelineBar = bar;
        bar.classList.add('is-active');
        timelineTooltip.textContent = '';

        const title = document.createElement('strong');
        title.className = 'timeline-tooltip-title';
        title.textContent = item.title;
        timelineTooltip.appendChild(title);

        const rows = [
            ['Начало:', TIMELINE.formatClock(item.actualStartMin)],
            ['Конец:', TIMELINE.formatClock(item.actualEndMin)],
            ['Длительность:', formatDuration(item.durationSec)]
        ];
        for (const [label, value] of rows) {
            const row = document.createElement('span');
            row.className = 'timeline-tooltip-row';
            const key = document.createElement('span');
            key.className = 'timeline-tooltip-key';
            key.textContent = label;
            const val = document.createElement('span');
            val.textContent = value;
            row.append(key, val);
            timelineTooltip.appendChild(row);
        }
        timelineTooltip.classList.remove('hidden');
        positionTimelineTooltip(bar);
    }

    function renderScheduleTimeline() {
        if (!state || !TIMELINE || !scheduleTimeline) return;
        hideTimelineTooltip();
        const tz = state.settings.timezone || 'Europe/Moscow';
        const todayKey = timelineTodayKey();
        if (!timelineDateKey) timelineDateKey = todayKey;
        const layout = TIMELINE.buildDayLayout({
            screenings: state.screenings || [],
            dayKey: timelineDateKey,
            timezone: tz
        });
        timelineDateLabel.textContent = TIMELINE.formatDayKeyLabel(timelineDateKey, todayKey);
        timelineTodayBtn.disabled = timelineDateKey === todayKey;
        scheduleTimeline.textContent = '';
        timelineLegend.textContent = '';

        if (!layout.items.length) {
            timelineEmpty.classList.remove('hidden');
            timelineScroll.classList.add('hidden');
            return;
        }
        timelineEmpty.classList.add('hidden');
        timelineScroll.classList.remove('hidden');

        const axis = makeEl('div', 'timeline-axis');
        for (let hour = 0; hour <= 24; hour += 2) {
            const tick = makeEl('span', 'timeline-axis-tick', `${String(hour).padStart(2, '0')}:00`);
            if (hour === 0) tick.classList.add('is-first');
            if (hour === 24) tick.classList.add('is-last');
            tick.style.left = `${(hour / 24) * 100}%`;
            axis.appendChild(tick);
        }

        const laneCount = Math.max(1, layout.lanes);
        const trackHeight =
            TIMELINE_TRACK_PAD * 2 +
            laneCount * TIMELINE_LANE_HEIGHT +
            (laneCount - 1) * TIMELINE_LANE_GAP;
        const track = makeEl('div', 'timeline-track');
        track.style.height = `${trackHeight}px`;

        for (let hour = 0; hour <= 24; hour += 1) {
            const line = makeEl('span', `timeline-grid-line${hour % 3 === 0 ? ' is-major' : ''}`);
            line.style.left = `${(hour / 24) * 100}%`;
            track.appendChild(line);
        }

        for (const item of layout.items) {
            const bar = document.createElement('button');
            bar.type = 'button';
            bar.className = `timeline-bar timeline-bar-${item.status}${
                item.continuedFromPrevDay ? ' is-clipped-start' : ''
            }${item.continuesNextDay ? ' is-clipped-end' : ''}`;
            bar.style.left = `${(item.startMin / TIMELINE.MINUTES_PER_DAY) * 100}%`;
            bar.style.width = `${((item.endMin - item.startMin) / TIMELINE.MINUTES_PER_DAY) * 100}%`;
            bar.style.top = `${TIMELINE_TRACK_PAD + item.lane * TIMELINE_LANE_STEP}px`;
            bar.style.background = item.color;
            bar.setAttribute(
                'aria-label',
                `${item.title}: начало ${TIMELINE.formatClock(item.actualStartMin)}, конец ${TIMELINE.formatClock(
                    item.actualEndMin
                )}`
            );
            if (item.endMin - item.startMin >= 90) {
                bar.appendChild(makeEl('span', 'timeline-bar-title', item.title));
            }
            const show = () => showTimelineTooltip(bar, item);
            bar.addEventListener('mouseenter', show);
            bar.addEventListener('focus', show);
            bar.addEventListener('click', show);
            bar.addEventListener('mouseleave', () => {
                if (activeTimelineBar === bar) hideTimelineTooltip();
            });
            bar.addEventListener('blur', () => {
                if (activeTimelineBar === bar) hideTimelineTooltip();
            });
            track.appendChild(bar);

            const legendItem = makeEl('div', 'timeline-legend-item');
            const swatch = makeEl('span', 'timeline-legend-swatch');
            swatch.style.background = item.color;
            const name = makeEl('span', 'timeline-legend-title', item.title);
            name.title = item.title;
            const time = makeEl(
                'span',
                'timeline-legend-time',
                `${TIMELINE.formatClock(item.actualStartMin)} — ${TIMELINE.formatClock(item.actualEndMin)}`
            );
            legendItem.append(swatch, name, time);
            timelineLegend.appendChild(legendItem);
        }

        scheduleTimeline.append(axis, track);
    }

    function renderScreenings() {
        const tz = state.settings.timezone;
        screeningTzHint.textContent = `Время указывается по часовому поясу: ${tz}`;
        fillScreeningMediaOptions();
        renderScheduleTimeline();

        screeningsList.textContent = '';
        const items = state.screenings || [];
        if (!items.length) {
            screeningsList.appendChild(emptyRow(5, 'Сеансов пока нет. Добавьте первый сеанс в форме выше.'));
            return;
        }
        for (const item of items) {
            const tr = document.createElement('tr');
            const tdDate = document.createElement('td');
            tdDate.dataset.label = 'Дата и время';
            if (item.startsAt) {
                tdDate.appendChild(makeEl('strong', '', formatDateTime(item.startsAt, tz, { year: 'numeric' })));
            } else {
                tdDate.appendChild(makeEl('span', 'muted small', 'Без даты'));
            }
            const tdTitle = document.createElement('td');
            tdTitle.dataset.label = 'Фильм';
            tdTitle.appendChild(makeEl('div', '', item.title));
            if (item.mediaTitle && item.title !== item.mediaTitle) {
                tdTitle.appendChild(makeEl('div', 'muted small', item.mediaTitle));
            }
            if (!item.mediaId) {
                tdTitle.appendChild(makeEl('div', 'muted small', 'Без фильма — запись в афише'));
            }
            if (item.genre) tdTitle.appendChild(makeEl('div', 'muted small', item.genre));
            if (item.description) tdTitle.appendChild(makeEl('div', 'muted small', item.description));
            if (item.hasCustomPoster) tdTitle.appendChild(makeEl('div', 'muted small', 'Своя картинка в афише'));
            const tdAuto = document.createElement('td');
            tdAuto.dataset.label = 'Автостарт';
            tdAuto.appendChild(makeEl('span', 'small', item.autoStart ? 'Да' : 'Нет'));
            const tdStatus = document.createElement('td');
            tdStatus.dataset.label = 'Статус';
            tdStatus.appendChild(makeBadge(statusLabel(item.status), item.status));
            if (item.hiddenFromPublic) {
                const hiddenBadge = makeBadge('Скрыт из афиши', 'hidden');
                hiddenBadge.classList.add('status-extra-badge');
                tdStatus.appendChild(hiddenBadge);
            }
            const tdActions = document.createElement('td');
            tdActions.dataset.label = 'Действия';
            const actions = makeEl('div', 'row-actions');

            if (item.mediaId && item.startsAt && ['scheduled', 'playing'].includes(item.status)) {
                actions.appendChild(makeButton('Следующим', { action: 'next', id: item.id }));
            }
            if (item.mediaId && ['scheduled', 'missed'].includes(item.status)) {
                actions.appendChild(makeButton('Запустить', { action: 'start', id: item.id, className: 'btn btn-primary btn-small' }));
            }
            if (['scheduled', 'missed'].includes(item.status)) {
                actions.appendChild(makeButton('Отменить', { action: 'cancel', id: item.id }));
            }
            if (['scheduled', 'missed', 'cancelled'].includes(item.status)) {
                actions.appendChild(makeButton('Изменить', { action: 'edit', id: item.id }));
                actions.appendChild(makeButton('Удалить', { action: 'delete', id: item.id, className: 'btn btn-danger btn-small' }));
            }
            if (item.status === 'completed' || !item.mediaId || !item.startsAt) {
                if (item.hiddenFromPublic) {
                    actions.appendChild(makeButton('Вернуть в афишу', { action: 'show', id: item.id }));
                } else {
                    actions.appendChild(makeButton('Убрать из афиши', { action: 'hide', id: item.id }));
                }
            }
            if (!actions.children.length) {
                actions.appendChild(makeEl('span', 'muted small', item.status === 'playing' ? 'Идёт в эфире' : '—'));
            }
            tdActions.appendChild(actions);
            tr.append(tdDate, tdTitle, tdAuto, tdStatus, tdActions);
            screeningsList.appendChild(tr);
        }
    }

    function queueItems() {
        return state && Array.isArray(state.queue) ? state.queue : [];
    }

    function generalQueueItems() {
        return queueItems()
            .filter((item) => item.queuePosition !== null && !item.queueAfterId)
            .sort((a, b) => a.queuePosition - b.queuePosition || a.id - b.id);
    }

    function anchoredQueueItems() {
        return queueItems().filter((item) => Boolean(item.queueAfterId));
    }

    function queueDescendantCount(id) {
        const items = queueItems();
        let count = 0;
        let frontier = [id];
        const seen = new Set([id]);
        while (frontier.length) {
            const next = [];
            for (const item of items) {
                if (item.queueAfterId && frontier.includes(item.queueAfterId) && !seen.has(item.id)) {
                    seen.add(item.id);
                    count += 1;
                    next.push(item.id);
                }
            }
            frontier = next;
        }
        return count;
    }

    function makeQueueRow(item, { general = false, index = 0, total = 0, anchored = false } = {}) {
        const row = makeEl('div', 'queue-item');
        const main = makeEl('div', 'queue-item-main');
        const titleLine = makeEl('div', 'queue-item-title');
        if (general) titleLine.appendChild(makeEl('span', 'queue-position', `${index + 1}.`));
        titleLine.appendChild(makeEl('strong', '', item.title));
        main.appendChild(titleLine);
        const metaParts = [];
        if (item.genre) metaParts.push(item.genre);
        if (item.durationSec) metaParts.push(formatDuration(item.durationSec));
        if (anchored) metaParts.push(`После «${item.queueAfterTitle || 'сеанса'}»`);
        if (metaParts.length) main.appendChild(makeEl('div', 'muted small', metaParts.join(' · ')));
        row.appendChild(main);

        const actions = makeEl('div', 'row-actions');
        actions.appendChild(
            makeButton('Запустить', {
                action: 'queue-start',
                id: item.id,
                className: 'btn btn-primary btn-small'
            })
        );
        if (general) {
            actions.appendChild(
                makeButton('Выше', {
                    action: 'queue-up',
                    id: item.id,
                    disabled: index === 0
                })
            );
            actions.appendChild(
                makeButton('Ниже', {
                    action: 'queue-down',
                    id: item.id,
                    disabled: index === total - 1
                })
            );
        }
        actions.appendChild(makeButton('Следующим', { action: 'queue-next', id: item.id }));
        actions.appendChild(
            makeButton('Убрать', {
                action: 'queue-remove',
                id: item.id,
                className: 'btn btn-danger btn-small'
            })
        );
        row.appendChild(actions);
        return row;
    }

    function renderQueue() {
        if (!queueList) return;
        const all = queueItems();
        const general = generalQueueItems();
        const anchored = anchoredQueueItems();
        queueCount.textContent = all.length ? `В очереди: ${all.length}` : '';
        queueList.textContent = '';
        if (!all.length) {
            queueList.appendChild(
                makeEl(
                    'div',
                    'empty-state empty-state-small',
                    'Очередь пуста. Выберите фильм и нажмите «Проиграть следующим после фильма» или добавьте фильм после сеанса в таблице ниже.'
                )
            );
            return;
        }
        if (general.length) {
            const section = makeEl('div', 'queue-section');
            section.appendChild(makeEl('h3', 'queue-section-title', 'После текущего фильма'));
            section.appendChild(
                makeEl(
                    'p',
                    'muted small',
                    'Фильмы запускаются по порядку после окончания текущего. Если зал свободен, первый стартует сразу.'
                )
            );
            const list = makeEl('div', 'queue-items');
            general.forEach((item, index) => {
                list.appendChild(makeQueueRow(item, { general: true, index, total: general.length }));
            });
            section.appendChild(list);
            queueList.appendChild(section);
        }
        if (anchored.length) {
            const section = makeEl('div', 'queue-section');
            section.appendChild(makeEl('h3', 'queue-section-title', 'После сеансов'));
            section.appendChild(
                makeEl('p', 'muted small', 'Такие фильмы ждут окончания указанного сеанса и запускаются сразу после него.')
            );
            const list = makeEl('div', 'queue-items');
            anchored.forEach((item) => {
                list.appendChild(makeQueueRow(item, { anchored: true }));
            });
            section.appendChild(list);
            queueList.appendChild(section);
        }
    }

    function openQueueAfterModal(item) {
        if (!item || !queueAfterModal) return;
        queueAfterId.value = String(item.id);
        queueAfterTarget.textContent = `Сеанс: «${item.title}»`;
        fillMediaSelect(queueAfterMedia, state.media.filter(isScheduleMedia), 'Нет подходящих фильмов');
        queueAfterModal.classList.remove('hidden');
        if (queueAfterMedia.focus) queueAfterMedia.focus();
    }

    function closeQueueAfterModal() {
        if (!queueAfterModal) return;
        queueAfterModal.classList.add('hidden');
        queueAfterId.value = '';
        queueAfterForm.reset();
    }

    if (queueAfterModalClose) queueAfterModalClose.addEventListener('click', closeQueueAfterModal);
    if (queueAfterCancel) queueAfterCancel.addEventListener('click', closeQueueAfterModal);

    if (queueAddBtn) {
        queueAddBtn.addEventListener('click', async () => {
            const mediaId = Number(queueMedia.value);
            if (!mediaId) {
                showToast('Выберите готовый фильм', 'error');
                return;
            }
            queueAddBtn.disabled = true;
            try {
                const data = await api('/api/admin/queue', { method: 'POST', body: { mediaId } });
                const startedNow = Boolean(data.playback && data.playback.active && data.playback.screeningId === data.item.id);
                showToast(
                    startedNow ? 'Фильм запущен — зал был свободен' : 'Фильм добавлен в очередь показа',
                    'success'
                );
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось добавить фильм в очередь');
            } finally {
                queueAddBtn.disabled = false;
            }
        });
    }

    if (queueAfterForm) {
        queueAfterForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const mediaId = Number(queueAfterMedia.value);
            const afterScreeningId = Number(queueAfterId.value);
            if (!mediaId) {
                showToast('Выберите готовый фильм', 'error');
                return;
            }
            if (!afterScreeningId) {
                closeQueueAfterModal();
                return;
            }
            try {
                await api('/api/admin/queue', { method: 'POST', body: { mediaId, afterScreeningId } });
                closeQueueAfterModal();
                showToast('Фильм поставлен следующим после выбранного сеанса', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось поставить фильм в очередь');
            }
        });
    }

    if (queueList) {
        queueList.addEventListener('click', async (e) => {
            const btn = e.target.closest('button[data-action]');
            if (!btn) return;
            const id = Number(btn.dataset.id);
            const item = queueItems().find((s) => s.id === id);
            if (!item) return;
            const action = btn.dataset.action;
            if (action === 'queue-start') {
                if (state.playback && state.playback.active && state.playback.screeningId !== id) {
                    if (!confirm('Сейчас идёт другой показ. Заменить его этим фильмом из очереди?')) return;
                }
                try {
                    const data = await api(`/api/admin/screenings/${id}/start`, { method: 'POST' });
                    state.playback = data.playback;
                    renderPlayback();
                    showToast('Фильм из очереди запущен', 'success');
                    switchTab('live');
                    refreshState();
                } catch (err) {
                    await handleError(err, 'Не удалось запустить фильм из очереди');
                }
            } else if (action === 'queue-remove') {
                const descendants = queueDescendantCount(id);
                const message = descendants
                    ? `Убрать «${item.title}» из очереди? Вместе с ним будут убраны следующие за ним фильмы: ${descendants}.`
                    : `Убрать «${item.title}» из очереди?`;
                if (!confirm(message)) return;
                try {
                    await api(`/api/admin/screenings/${id}`, { method: 'DELETE' });
                    if (Number(screeningId.value) === id) resetScreeningForm();
                    showToast('Фильм убран из очереди', 'success');
                    refreshState();
                } catch (err) {
                    await handleError(err, 'Не удалось убрать фильм из очереди');
                }
            } else if (action === 'queue-up' || action === 'queue-down') {
                const general = generalQueueItems();
                const index = general.findIndex((s) => s.id === id);
                const swapWith = action === 'queue-up' ? index - 1 : index + 1;
                if (index < 0 || swapWith < 0 || swapWith >= general.length) return;
                const ids = general.map((s) => s.id);
                [ids[index], ids[swapWith]] = [ids[swapWith], ids[index]];
                try {
                    await api('/api/admin/queue/order', { method: 'PATCH', body: { ids } });
                    refreshState();
                } catch (err) {
                    await handleError(err, 'Не удалось изменить порядок очереди');
                }
            } else if (action === 'queue-next') {
                openQueueAfterModal(item);
            }
        });
    }

    screeningsList.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const item = state.screenings.find((s) => s.id === id);
        if (!item) return;
        const action = btn.dataset.action;
        if (action === 'next') {
            openQueueAfterModal(item);
        } else if (action === 'start') {
            if (state.playback && state.playback.active && state.playback.screeningId !== id) {
                if (!confirm('Сейчас идёт другой показ. Заменить его этим сеансом?')) return;
            }
            try {
                const data = await api(`/api/admin/screenings/${id}/start`, { method: 'POST' });
                state.playback = data.playback;
                if (data.item) {
                    const idx = state.screenings.findIndex((s) => s.id === id);
                    if (idx >= 0) state.screenings[idx] = data.item;
                }
                renderPlayback();
                renderScreenings();
                showToast('Сеанс запущен', 'success');
                switchTab('live');
            } catch (err) {
                await handleError(err, 'Не удалось запустить сеанс');
            }
        } else if (action === 'edit') {
            startScreeningEdit(item);
        } else if (action === 'hide' || action === 'show') {
            const hide = action === 'hide';
            const isAnnouncement = !item.mediaId || !item.startsAt;
            const hideMessage = hide
                ? isAnnouncement
                    ? 'Убрать запись из афиши? Она останется в админке.'
                    : 'Убрать завершённый сеанс из афиши? Он останется в истории админки.'
                : 'Вернуть сеанс в афишу?';
            if (!confirm(hideMessage)) return;
            try {
                await api(`/api/admin/screenings/${id}/visibility`, { method: 'PATCH', body: { hidden: hide } });
                showToast(hide ? 'Сеанс убран из афиши' : 'Сеанс возвращён в афишу', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, hide ? 'Не удалось убрать сеанс из афиши' : 'Не удалось вернуть сеанс в афишу');
            }
        } else if (action === 'cancel') {
            if (!confirm('Отменить сеанс? Он останется в списке со статусом «Отменён».')) return;
            try {
                await api(`/api/admin/screenings/${id}`, { method: 'PATCH', body: { status: 'cancelled' } });
                showToast('Сеанс отменён', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось отменить сеанс');
            }
        } else if (action === 'delete') {
            if (!confirm('Удалить сеанс из расписания?')) return;
            try {
                await api(`/api/admin/screenings/${id}`, { method: 'DELETE' });
                if (Number(screeningId.value) === id) resetScreeningForm();
                showToast('Сеанс удалён', 'success');
                refreshState();
            } catch (err) {
                await handleError(err, 'Не удалось удалить сеанс');
            }
        }
    });

    function resetScreeningForm() {
        screeningId.value = '';
        screeningFormTitle.textContent = 'Новый сеанс';
        screeningSubmit.textContent = 'Добавить в афишу';
        screeningCancelEdit.classList.add('hidden');
        screeningForm.reset();
        screeningMedia.value = '';
        screeningAutoDefault = true;
        updateScreeningAutoState();
        resetScreeningPosterUi();
        if (state) fillScreeningMediaOptions();
    }

    function startScreeningEdit(item) {
        screeningId.value = String(item.id);
        screeningFormTitle.textContent = item.mediaId ? 'Редактировать сеанс' : 'Редактировать запись афиши';
        screeningSubmit.textContent = 'Сохранить изменения';
        screeningCancelEdit.classList.remove('hidden');
        fillScreeningMediaOptions();
        screeningMedia.value = item.mediaId ? String(item.mediaId) : '';
        screeningAutoDefault = item.mediaId ? Boolean(item.autoStart) : true;
        screeningStarts.value = item.startsAt ? toLocalInput(item.startsAt, state.settings.timezone) : '';
        screeningTitleOverride.value = item.titleOverride || '';
        screeningGenreOverride.value = item.genreOverride || '';
        if (screeningDescriptionOverride) {
            screeningDescriptionOverride.value = item.descriptionOverride || item.description || '';
        }
        screeningAuto.checked = Boolean(item.autoStart);
        updateScreeningAutoState();
        if (item.mediaId && screeningAuto.disabled) screeningAuto.disabled = false;
        resetScreeningPosterUi();
        screeningForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
        screeningStarts.focus();
    }

    screeningMedia.addEventListener('change', updateScreeningAutoState);
    screeningCancelEdit.addEventListener('click', resetScreeningForm);

    if (TIMELINE && timelinePrevBtn) {
        timelinePrevBtn.addEventListener('click', () => {
            timelineDateKey = TIMELINE.shiftDayKey(timelineDateKey || timelineTodayKey(), -1);
            renderScheduleTimeline();
        });
        timelineNextBtn.addEventListener('click', () => {
            timelineDateKey = TIMELINE.shiftDayKey(timelineDateKey || timelineTodayKey(), 1);
            renderScheduleTimeline();
        });
        timelineTodayBtn.addEventListener('click', () => {
            timelineDateKey = timelineTodayKey();
            renderScheduleTimeline();
        });
        timelineScroll.addEventListener('scroll', hideTimelineTooltip, { passive: true });
        document.addEventListener('click', (e) => {
            if (timelineTooltip.classList.contains('hidden')) return;
            if (e.target && e.target.closest && e.target.closest('.timeline-bar')) return;
            hideTimelineTooltip();
        });
        window.addEventListener('resize', hideTimelineTooltip);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') hideTimelineTooltip();
        });
    }

    screeningForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (screeningSubmitting) return;
        const editIdValue = screeningId.value ? Number(screeningId.value) : null;
        const mediaId = Number(screeningMedia.value) || null;
        const startsAtLocal = screeningStarts.value || null;
        const titleOverride = screeningTitleOverride.value.trim();
        if (!mediaId && !titleOverride) {
            showToast('Укажите название для афиши или выберите фильм', 'error');
            return;
        }
        const body = {
            mediaId,
            startsAtLocal,
            autoStart: mediaId ? screeningAuto.checked : false,
            titleOverride,
            genreOverride: screeningGenreOverride.value.trim(),
            descriptionOverride: screeningDescriptionOverride ? screeningDescriptionOverride.value.trim() : ''
        };
        const posterFile =
            pendingScreeningPosterFile || (screeningPosterFile.files && screeningPosterFile.files[0]) || null;
        screeningSubmitting = true;
        screeningSubmit.disabled = true;
        try {
            let savedItem = null;
            if (editIdValue) {
                const data = await api(`/api/admin/screenings/${editIdValue}`, { method: 'PATCH', body });
                savedItem = data && data.item;
                showToast('Сеанс обновлён', 'success');
            } else {
                const data = await api('/api/admin/screenings', { method: 'POST', body });
                savedItem = data && data.item;
                showToast('Сеанс добавлен в афишу', 'success');
            }
            const targetId = editIdValue || (savedItem && savedItem.id);
            let posterFailed = false;
            if (targetId && posterFile) {
                try {
                    const form = new FormData();
                    form.append('image', posterFile);
                    await api(`/api/admin/screenings/${targetId}/poster`, { method: 'POST', body: form });
                } catch (err) {
                    posterFailed = true;
                    showToast(
                        `Сеанс сохранён, но картинку загрузить не удалось: ${err.message || 'ошибка загрузки'}`,
                        'error',
                        9000
                    );
                }
            } else if (targetId && editIdValue && screeningRemovePoster) {
                try {
                    await api(`/api/admin/screenings/${targetId}/poster`, { method: 'DELETE' });
                } catch (err) {
                    posterFailed = true;
                    showToast(`Не удалось удалить свою картинку: ${err.message || 'ошибка'}`, 'error', 9000);
                }
            }
            if (posterFailed) {
                if (!editIdValue && savedItem) {
                    screeningId.value = String(savedItem.id);
                    screeningFormTitle.textContent =
                        savedItem.mediaId ? 'Редактировать сеанс' : 'Редактировать запись афиши';
                    screeningSubmit.textContent = 'Сохранить изменения';
                    screeningCancelEdit.classList.remove('hidden');
                    if (posterFile) screeningRemovePoster = false;
                }
            } else {
                resetScreeningForm();
            }
            if (savedItem && savedItem.startsAt) {
                timelineDateKey = formatDateKey(savedItem.startsAt, state.settings.timezone);
            }
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось сохранить сеанс');
        } finally {
            screeningSubmitting = false;
            screeningSubmit.disabled = false;
        }
    });

    // --- Внешние кодировщики ---
    function renderEncoders() {
        if (!encodersList) return;
        const items = state.encoders || [];
        encodersCount.textContent = items.length ? `Компьютеров: ${items.length}` : '';
        encodersList.textContent = '';
        if (!items.length) {
            encodersList.appendChild(
                makeEl(
                    'div',
                    'empty-state empty-state-small',
                    'Помощники пока не подключены. Нажмите «Подключить компьютер» и введите код в локальной панели помощника.'
                )
            );
            return;
        }
        for (const item of items) {
            const row = makeEl('div', 'encoder-item');
            const main = makeEl('div', 'encoder-item-main');
            const titleLine = makeEl('div', 'encoder-item-title');
            titleLine.appendChild(makeEl('strong', '', item.name));
            let statusText = 'Офлайн';
            let statusClass = 'idle';
            if (item.online) {
                if (item.status === 'encoding') {
                    statusText = 'Кодирует';
                    statusClass = 'playing';
                } else if (item.status === 'paused') {
                    statusText = 'На паузе';
                    statusClass = 'scheduled';
                } else if (item.status === 'error') {
                    statusText = 'Ошибка';
                    statusClass = 'failed';
                } else {
                    statusText = 'Онлайн';
                    statusClass = 'ready';
                }
            }
            titleLine.appendChild(makeBadge(statusText, statusClass));
            if (!item.enabled) titleLine.appendChild(makeBadge('Выключен', 'cancelled'));
            main.appendChild(titleLine);
            const meta = [];
            if (item.version) meta.push(`версия ${item.version}`);
            if (item.lastSeenAt) meta.push(`на связи: ${formatDateTime(item.lastSeenAt, state.settings.timezone)}`);
            if (meta.length) main.appendChild(makeEl('div', 'muted small', meta.join(' · ')));
            if (item.currentMediaTitle) {
                const jobLine = `Сейчас: «${item.currentMediaTitle}»`;
                main.appendChild(
                    makeEl(
                        'div',
                        'small',
                        item.currentProgress !== null && item.currentProgress !== undefined
                            ? `${jobLine} · ${item.currentProgress}%`
                            : jobLine
                    )
                );
            }
            if (item.lastError) {
                const err = makeEl('div', 'media-error small', item.lastError);
                err.title = item.lastError;
                main.appendChild(err);
            }
            row.appendChild(main);
            const actions = makeEl('div', 'row-actions');
            actions.appendChild(
                makeButton(item.enabled ? 'Выключить' : 'Включить', {
                    action: 'encoder-toggle',
                    id: item.id
                })
            );
            actions.appendChild(
                makeButton('Отозвать', {
                    action: 'encoder-revoke',
                    id: item.id,
                    className: 'btn btn-danger btn-small'
                })
            );
            row.appendChild(actions);
            encodersList.appendChild(row);
        }
    }

    if (pairingCodeBtn) {
        pairingCodeBtn.addEventListener('click', async () => {
            pairingCodeBtn.disabled = true;
            try {
                const data = await api('/api/admin/encoders/pairing-code', { method: 'POST' });
                pairingCodeExpiresAt = data.expiresAt || null;
                pairingCodeValue.textContent = data.code || '';
                if (pairingCodeBox) pairingCodeBox.classList.remove('hidden');
                if (pairingCodeExpires) {
                    pairingCodeExpires.textContent = pairingCodeExpiresAt
                        ? `до ${formatDateTime(pairingCodeExpiresAt, state.settings.timezone)}`
                        : '';
                }
                showToast('Код подключения создан', 'success');
            } catch (err) {
                await handleError(err, 'Не удалось создать код подключения');
            } finally {
                pairingCodeBtn.disabled = false;
            }
        });
    }

    if (encodersList) {
        encodersList.addEventListener('click', async (e) => {
            const btn = e.target.closest('button[data-action]');
            if (!btn) return;
            const id = Number(btn.dataset.id);
            const item = (state.encoders || []).find((enc) => enc.id === id);
            if (!item) return;
            if (btn.dataset.action === 'encoder-toggle') {
                try {
                    await api(`/api/admin/encoders/${id}`, {
                        method: 'PATCH',
                        body: { enabled: !item.enabled }
                    });
                    showToast(item.enabled ? 'Компьютер выключен' : 'Компьютер включён', 'success');
                    refreshState();
                } catch (err) {
                    await handleError(err, 'Не удалось изменить состояние компьютера');
                }
            } else if (btn.dataset.action === 'encoder-revoke') {
                if (
                    !confirm(
                        `Отозвать компьютер «${item.name}»? Текущее задание вернётся в очередь, для продолжения понадобится новый код.`
                    )
                ) {
                    return;
                }
                try {
                    await api(`/api/admin/encoders/${id}`, { method: 'DELETE' });
                    showToast('Компьютер отозван', 'success');
                    refreshState();
                } catch (err) {
                    await handleError(err, 'Не удалось отозвать компьютер');
                }
            }
        });
    }

    // --- Чат ---
    function fillChatSettingsForm() {
        const s = state.settings;
        chatEnabled.checked = Boolean(s.chatEnabled);
        chatSlow.value = String(s.chatSlowModeSec || 0);
        chatBanned.value = (s.bannedWords || []).join(', ');
        if (chatBlockLinks) chatBlockLinks.checked = Boolean(s.chatBlockLinks);
        if (chatBlockZalgo) chatBlockZalgo.checked = Boolean(s.chatBlockZalgo);
        if (chatBlockBannedWords) chatBlockBannedWords.checked = Boolean(s.chatBlockBannedWords);
        if (chatAntiSpam) chatAntiSpam.checked = Boolean(s.chatAntiSpam);
    }

    function fillSettingsForms() {
        const s = state.settings;
        siteTitleInput.value = s.siteTitle;
        hallNameInput.value = s.hallName;
        if (!timezonePopulated) {
            timezonePopulated = true;
            let zones = [];
            try {
                zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
            } catch {
                zones = [];
            }
            if (!zones.length) {
                zones = ['Europe/Moscow', 'Europe/Kaliningrad', 'Asia/Yekaterinburg', 'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Vladivostok', 'UTC'];
            }
            if (!zones.includes(s.timezone)) zones.push(s.timezone);
            timezoneSelect.textContent = '';
            for (const zone of zones) {
                const option = document.createElement('option');
                option.value = zone;
                option.textContent = zone;
                timezoneSelect.appendChild(option);
            }
        }
        timezoneSelect.value = s.timezone;
        autoGraceInput.value = String(s.autoStartGraceMin);
        if (viewerLimitInput) viewerLimitInput.value = String(Number(s.viewerLimit) || 0);
        if (ipViewerLimitInput) ipViewerLimitInput.value = String(Number(s.ipViewerLimit) || 0);
        if (snowEnabled) snowEnabled.checked = s.snowEnabled !== false;
        if (externalEncodingEnabled) externalEncodingEnabled.checked = Boolean(s.externalEncodingEnabled);
        if (introShuffle) introShuffle.checked = Boolean(s.shuffleIntros);
        if (introOnceDay) introOnceDay.checked = Boolean(s.introsOncePerDay);
        if (adShuffle) adShuffle.checked = Boolean(s.shuffleAds);
        if (adOnceDay) adOnceDay.checked = Boolean(s.adsOncePerDay);
        fillChatSettingsForm();
    }

    chatSettingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const slow = Number(chatSlow.value);
        if (!Number.isInteger(slow) || slow < 0 || slow > 300) {
            showToast('Медленный режим: целое число от 0 до 300 секунд', 'error');
            return;
        }
        try {
            const data = await api('/api/admin/settings', {
                method: 'PATCH',
                body: {
                    chatEnabled: chatEnabled.checked,
                    chatSlowModeSec: slow,
                    bannedWords: chatBanned.value,
                    chatBlockLinks: chatBlockLinks ? chatBlockLinks.checked : true,
                    chatBlockZalgo: chatBlockZalgo ? chatBlockZalgo.checked : true,
                    chatBlockBannedWords: chatBlockBannedWords ? chatBlockBannedWords.checked : false,
                    chatAntiSpam: chatAntiSpam ? chatAntiSpam.checked : true
                }
            });
            state.settings = data.settings;
            fillChatSettingsForm();
            showToast('Настройки чата сохранены', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось сохранить настройки чата');
        }
    });

    function renderChatModeration() {
        chatModerationList.textContent = '';
        const messages = state.chatMessages || [];
        if (!messages.length) {
            chatModerationList.appendChild(makeEl('div', 'empty-state empty-state-small', 'В чате пока нет сообщений'));
            return;
        }
        for (const msg of messages) {
            const row = makeEl('div', 'moderation-row');
            const meta = makeEl('div', 'moderation-meta');
            appendNickname(meta, msg.nickname, msg.emoji);
            meta.appendChild(makeEl('span', 'muted small', formatDateTime(msg.createdAt, state.settings.timezone)));
            if (msg.ip) meta.appendChild(makeEl('code', 'moderation-ip', msg.ip));
            const text = makeEl('div', 'moderation-text', msg.text);
            const del = makeButton('Удалить', { action: 'delete', id: msg.id, className: 'btn btn-danger btn-small' });
            row.append(meta, text, del);
            chatModerationList.appendChild(row);
        }
    }

    chatModerationList.addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action="delete"]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        if (!confirm('Удалить это сообщение из чата?')) return;
        try {
            await api(`/api/admin/chat/messages/${id}`, { method: 'DELETE' });
            showToast('Сообщение удалено', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось удалить сообщение');
        }
    });

    chatClearBtn.addEventListener('click', async () => {
        if (!confirm('Очистить всю историю чата? Сообщения исчезнут у всех зрителей.')) return;
        try {
            await api('/api/admin/chat/clear', { method: 'POST' });
            showToast('История чата очищена', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось очистить чат');
        }
    });

    // --- Настройки ---
    settingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const grace = Number(autoGraceInput.value);
        if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
            showToast('Льготный период: целое число от 0 до 240 минут', 'error');
            return;
        }
        const viewerLimit = Number(viewerLimitInput ? viewerLimitInput.value : 0);
        if (!Number.isInteger(viewerLimit) || viewerLimit < 0 || viewerLimit > 100000) {
            showToast('Лимит зрителей: целое число от 0 до 100000', 'error');
            return;
        }
        const ipViewerLimit = Number(ipViewerLimitInput ? ipViewerLimitInput.value : 0);
        if (!Number.isInteger(ipViewerLimit) || ipViewerLimit < 0 || ipViewerLimit > 1000) {
            showToast('Лимит с одного IP: целое число от 0 до 1000', 'error');
            return;
        }
        try {
            const data = await api('/api/admin/settings', {
                method: 'PATCH',
                body: {
                    siteTitle: siteTitleInput.value.trim(),
                    hallName: hallNameInput.value.trim(),
                    timezone: timezoneSelect.value,
                    autoStartGraceMin: grace,
                    viewerLimit,
                    ipViewerLimit,
                    snowEnabled: snowEnabled ? snowEnabled.checked : true,
                    externalEncodingEnabled: externalEncodingEnabled ? externalEncodingEnabled.checked : false
                }
            });
            state.settings = data.settings;
            fillSettingsForms();
            showToast('Настройки сохранены', 'success');
            refreshState();
        } catch (err) {
            await handleError(err, 'Не удалось сохранить настройки');
        }
    });

    passwordForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cur = currentPassword.value;
        const next = newPassword.value;
        const confirmValue = confirmPassword.value;
        if (!cur || !next) {
            showToast('Заполните все поля пароля', 'error');
            return;
        }
        if (next.length < 10) {
            showToast('Новый пароль должен быть не короче 10 символов', 'error');
            return;
        }
        if (next !== confirmValue) {
            showToast('Новые пароли не совпадают', 'error');
            return;
        }
        try {
            await api('/api/admin/password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
            passwordForm.reset();
            showToast('Пароль изменён. Остальные сессии завершены.', 'success');
        } catch (err) {
            await handleError(err, 'Не удалось изменить пароль');
        }
    });

    // --- Резервное обновление статусов обработки ---
    setInterval(() => {
        if (!authenticated || !state) return;
        const busy = [...(state.media || []), ...(state.intros || []), ...(state.ads || [])].some(
            (m) => m.status === 'queued' || m.status === 'processing'
        );
        if (busy || currentTab === 'settings' || currentTab === 'library') scheduleRefresh(0);
    }, 5000);

    // --- Старт ---
    (async function init() {
        initSocket();
        try {
            await api('/api/admin/me');
            onAuthenticated();
        } catch {
            showLogin();
        }
    })();
})();
