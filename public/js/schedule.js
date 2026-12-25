(function () {
    'use strict';

    const {
        $,
        api,
        assetUrl,
        socketIo,
        formatDateKey,
        formatDateLabel,
        formatTime,
        formatDuration,
        formatRestrictionUntil,
        banDetailsFromError,
        statusLabel
    } = window.ITD;

    const list = $('#schedule-list');
    const siteTitle = $('#site-title');
    const subtitle = $('#schedule-subtitle');
    const banOverlay = $('#ban-overlay');
    const banReason = $('#ban-reason');
    const banUntil = $('#ban-until');
    const banRefreshBtn = $('#ban-refresh-btn');
    let settings = { siteTitle: 'ИТД Cinema', hallName: 'Большой зал', timezone: 'Europe/Moscow' };
    let scheduleItems = [];
    let queueItems = [];
    let afishaAnnouncements = [];
    let playbackActive = false;
    let loading = false;

    function showBan(details) {
        if (!details) return;
        banReason.textContent = details.reason ? `Причина: ${details.reason}` : 'Причина не указана.';
        banUntil.textContent = `Ограничение действует ${formatRestrictionUntil(details.expiresAt, settings.timezone)}.`;
        banOverlay.classList.remove('hidden');
    }

    function hideBan() {
        banOverlay.classList.add('hidden');
    }

    function makeIcon(id) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'meta-icon');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', `#${id}`);
        svg.appendChild(use);
        return svg;
    }

    function makeMetaItem(iconId, text) {
        const span = document.createElement('span');
        span.className = 'movie-meta-item';
        if (iconId) span.appendChild(makeIcon(iconId));
        span.appendChild(document.createTextNode(text));
        return span;
    }

    function makeCard(item, { compact = false, queued = false, idleQueue = false, queueNumber = null } = {}) {
        const card = document.createElement('article');
        card.className = `movie-card${item.status === 'playing' ? ' movie-card-live' : ''}${compact ? ' movie-card-compact' : ''}${queued ? ' movie-card-queue' : ''}`;

        const posterWrap = document.createElement('div');
        posterWrap.className = 'movie-poster';
        if (item.posterUrl) {
            const img = document.createElement('img');
            img.src = assetUrl(item.posterUrl);
            img.alt = `Постер: ${item.title}`;
            img.loading = 'lazy';
            posterWrap.appendChild(img);
        } else {
            const placeholder = document.createElement('div');
            placeholder.className = 'poster-placeholder';
            placeholder.textContent = 'ИТД';
            posterWrap.appendChild(placeholder);
        }
        card.appendChild(posterWrap);

        const body = document.createElement('div');
        body.className = 'movie-card-body';

        const top = document.createElement('div');
        top.className = 'movie-card-top';
        const badge = document.createElement('span');
        badge.className = `badge badge-${queued ? 'queued' : item.status}`;
        badge.textContent = queued ? statusLabel('queued') : statusLabel(item.status);
        top.appendChild(badge);
        body.appendChild(top);

        const title = document.createElement('h3');
        title.textContent = item.title;
        body.appendChild(title);

        if (item.genre) {
            const genre = document.createElement('p');
            genre.className = 'movie-genre';
            genre.textContent = item.genre;
            body.appendChild(genre);
        }

        const meta = document.createElement('div');
        meta.className = 'movie-meta';
        if (queued) {
            const label = document.createElement('span');
            label.className = 'queue-after-label';
            if (idleQueue) {
                label.textContent = `Очередь ${queueNumber || 1}`;
            } else {
                label.textContent = item.queueAfterId
                    ? `После «${item.queueAfterTitle || 'сеанса'}»`
                    : item.queuePosition && item.queuePosition > 1
                      ? 'Следующий в очереди'
                      : 'После текущего фильма';
            }
            meta.appendChild(label);
        } else {
            const time = document.createElement('span');
            time.className = 'movie-time';
            time.textContent = formatTime(item.startsAt, settings.timezone);
            meta.appendChild(time);
            const date = makeMetaItem('icon-calendar', formatDateLabel(item.startsAt, settings.timezone));
            meta.appendChild(date);
        }
        if (item.durationSec) {
            const duration = makeMetaItem('icon-clock', formatDuration(item.durationSec));
            meta.appendChild(duration);
        }
        body.appendChild(meta);

        if (!queued && item.status === 'playing') {
            const link = document.createElement('a');
            link.href = '/';
            link.className = 'btn btn-primary btn-small';
            link.textContent = 'Смотреть в зале';
            body.appendChild(link);
        }

        card.appendChild(body);
        return card;
    }

    function makeAfishaCard(item) {
        const card = document.createElement('article');
        card.className = 'afisha-card';

        const posterWrap = document.createElement('div');
        posterWrap.className = 'afisha-card-poster';
        const imageUrl = item.posterUrl || item.imageUrl;
        if (imageUrl) {
            const img = document.createElement('img');
            img.src = assetUrl(imageUrl);
            img.alt = `Афиша: ${item.title}`;
            img.loading = 'lazy';
            posterWrap.appendChild(img);
        } else {
            const placeholder = document.createElement('div');
            placeholder.className = 'poster-placeholder';
            placeholder.textContent = 'ИТД';
            posterWrap.appendChild(placeholder);
        }
        card.appendChild(posterWrap);

        const body = document.createElement('div');
        body.className = 'afisha-card-body';
        const title = document.createElement('h3');
        title.textContent = item.title;
        body.appendChild(title);
        if (item.genre) {
            const genre = document.createElement('p');
            genre.className = 'movie-genre';
            genre.textContent = item.genre;
            body.appendChild(genre);
        }
        if (item.description) {
            const description = document.createElement('p');
            description.className = 'muted';
            description.textContent = item.description;
            body.appendChild(description);
        }
        if (item.startsAt) {
            const meta = document.createElement('div');
            meta.className = 'movie-meta';
            const time = document.createElement('span');
            time.className = 'movie-time';
            time.textContent = formatTime(item.startsAt, settings.timezone);
            meta.appendChild(time);
            meta.appendChild(makeMetaItem('icon-calendar', formatDateLabel(item.startsAt, settings.timezone)));
            body.appendChild(meta);
        }
        card.appendChild(body);
        return card;
    }

    function render() {
        list.textContent = '';
        const timezone = settings.timezone;
        const now = Date.now();
        const live = scheduleItems.filter((i) => i.status === 'playing');
        const showActive = playbackActive || live.length > 0;
        const upcoming = scheduleItems.filter((i) => i.status === 'scheduled');
        const past = scheduleItems
            .filter((i) => i.status === 'completed' && !i.hiddenFromPublic && now - i.startsAt < 24 * 60 * 60 * 1000)
            .sort((a, b) => b.startsAt - a.startsAt);

        if (!live.length && !upcoming.length && !queueItems.length && !past.length && !afishaAnnouncements.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            empty.textContent = 'Сеансов пока нет. Администратор скоро добавит расписание.';
            list.appendChild(empty);
            return;
        }

        if (afishaAnnouncements.length) {
            const section = document.createElement('section');
            section.className = 'schedule-section schedule-section-afisha';
            const heading = document.createElement('h3');
            heading.className = 'schedule-section-title';
            heading.textContent = 'Афиша';
            section.appendChild(heading);
            const grid = document.createElement('div');
            grid.className = 'afisha-grid';
            afishaAnnouncements.forEach((item) => grid.appendChild(makeAfishaCard(item)));
            section.appendChild(grid);
            list.appendChild(section);
        }

        if (live.length) {
            const section = document.createElement('section');
            section.className = 'schedule-section';
            const heading = document.createElement('h3');
            heading.className = 'schedule-section-title';
            heading.textContent = 'Сейчас в зале';
            section.appendChild(heading);
            const grid = document.createElement('div');
            grid.className = 'schedule-grid';
            live.forEach((item) => grid.appendChild(makeCard(item)));
            section.appendChild(grid);
            list.appendChild(section);
        }

        if (showActive && queueItems.length) {
            const section = document.createElement('section');
            section.className = 'schedule-section schedule-section-queue';
            const heading = document.createElement('h3');
            heading.className = 'schedule-section-title';
            heading.textContent = 'Очередь показа';
            section.appendChild(heading);
            const grid = document.createElement('div');
            grid.className = 'schedule-grid';
            queueItems.forEach((item) => grid.appendChild(makeCard(item, { queued: true })));
            section.appendChild(grid);
            list.appendChild(section);
        }

        const idleQueue = showActive ? [] : queueItems;
        if (upcoming.length || idleQueue.length) {
            const section = document.createElement('section');
            section.className = 'schedule-section';
            const heading = document.createElement('h3');
            heading.className = 'schedule-section-title';
            heading.textContent = 'Ближайшие сеансы';
            section.appendChild(heading);
            if (idleQueue.length) {
                const queueGrid = document.createElement('div');
                queueGrid.className = 'schedule-grid schedule-queue-upcoming';
                idleQueue.forEach((item, index) =>
                    queueGrid.appendChild(
                        makeCard(item, { queued: true, idleQueue: true, queueNumber: index + 1 })
                    )
                );
                section.appendChild(queueGrid);
            }
            if (upcoming.length) {
                const groups = new Map();
                for (const item of upcoming) {
                    const key = formatDateKey(item.startsAt, timezone);
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key).push(item);
                }
                const sortedKeys = Array.from(groups.keys()).sort();
                for (const key of sortedKeys) {
                    const items = groups.get(key).sort((a, b) => a.startsAt - b.startsAt);
                    const day = document.createElement('div');
                    day.className = 'schedule-day';
                    const dayTitle = document.createElement('h4');
                    dayTitle.className = 'schedule-day-title';
                    dayTitle.textContent = formatDateLabel(items[0].startsAt, timezone);
                    day.appendChild(dayTitle);
                    const grid = document.createElement('div');
                    grid.className = 'schedule-grid';
                    items.forEach((item) => grid.appendChild(makeCard(item)));
                    day.appendChild(grid);
                    section.appendChild(day);
                }
            }
            list.appendChild(section);
        }

        if (past.length) {
            const section = document.createElement('section');
            section.className = 'schedule-section schedule-section-past';
            const heading = document.createElement('h3');
            heading.className = 'schedule-section-title';
            heading.textContent = 'Завершённые за сутки';
            section.appendChild(heading);
            const grid = document.createElement('div');
            grid.className = 'schedule-grid schedule-grid-compact';
            past.slice(0, 8).forEach((item) => grid.appendChild(makeCard(item, { compact: true })));
            section.appendChild(grid);
            list.appendChild(section);
        }
    }

    async function load() {
        if (loading) return;
        loading = true;
        try {
            const data = await api('/api/public/schedule');
            scheduleItems = data.items || [];
            queueItems = data.queue || [];
            afishaAnnouncements = Array.isArray(data.announcements) ? data.announcements : data.posters || [];
            playbackActive = Boolean(data.playbackActive);
            if (data.timezone) settings.timezone = data.timezone;
            hideBan();
            render();
        } catch (err) {
            const ban = banDetailsFromError(err);
            if (ban) {
                showBan(ban);
            } else {
                list.textContent = '';
                const empty = document.createElement('div');
                empty.className = 'empty-state';
                empty.textContent = 'Не удалось загрузить афишу. Попробуйте обновить страницу.';
                list.appendChild(empty);
            }
        } finally {
            loading = false;
        }
    }

    const socket = socketIo();
    socket.on('schedule:changed', load);
    socket.on('settings:updated', (next) => {
        settings = { ...settings, ...(next || {}) };
        applySettings();
        render();
    });
    socket.on('restriction:updated', (state) => {
        if (!state) return;
        if (state.banned) {
            showBan({ reason: state.banned.reason, expiresAt: state.banned.expiresAt });
        } else if (!banOverlay.classList.contains('hidden')) {
            hideBan();
            load();
        }
    });
    socket.on('connect_error', (err) => {
        const data = err && err.data;
        if (data && data.code === 'IP_BANNED') {
            showBan({ reason: data.reason, expiresAt: data.expiresAt });
        }
    });
    socket.on('playback:state', (snapshot) => {
        const nextActive = Boolean(snapshot && snapshot.active);
        if (nextActive === playbackActive) return;
        playbackActive = nextActive;
        render();
    });

    function applySettings() {
        siteTitle.textContent = settings.siteTitle;
        document.title = `Афиша сеансов — ${settings.siteTitle}`;
        subtitle.textContent = `${settings.hallName} · время указано по часовому поясу ${settings.timezone}`;
    }

    banRefreshBtn.addEventListener('click', () => location.reload());

    (async function init() {
        let banned = false;
        try {
            const state = await api('/api/public/state');
            settings = { ...settings, ...(state.settings || {}) };
        } catch (err) {
            const ban = banDetailsFromError(err);
            if (ban) {
                banned = true;
                applySettings();
                showBan(ban);
            }
        }
        applySettings();
        if (!banned) {
            await load();
            socket.connect();
        }
    })();
})();
