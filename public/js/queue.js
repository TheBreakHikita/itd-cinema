(function () {
    'use strict';

    const { $, api, formatRestrictionUntil, banDetailsFromError } = window.ITD;

    const siteTitle = $('#site-title');
    const reasonNode = $('#queue-reason');
    const countsNode = $('#queue-counts');
    const statusNode = $('#queue-status');
    const checkBtn = $('#queue-check-btn');
    const banOverlay = $('#ban-overlay');
    const banReason = $('#ban-reason');
    const banUntil = $('#ban-until');
    const banRefreshBtn = $('#ban-refresh-btn');

    const params = new URLSearchParams(location.search);
    const initialReason = String(params.get('reason') || '').toUpperCase();
    let settings = { siteTitle: 'ИТД Cinema', hallName: 'Большой зал', timezone: 'Europe/Moscow' };
    let loading = false;
    let redirectTimer = null;

    function showBan(details) {
        if (!details) return;
        banReason.textContent = details.reason ? `Причина: ${details.reason}` : 'Причина не указана.';
        banUntil.textContent = `Ограничение действует ${formatRestrictionUntil(details.expiresAt, settings.timezone)}.`;
        banOverlay.classList.remove('hidden');
    }

    function hideBan() {
        banOverlay.classList.add('hidden');
    }

    function reasonText(status) {
        const reason = status.reason || initialReason;
        const viewers = Number(status.viewers) || 0;
        const viewerLimit = Number(status.viewerLimit) || 0;
        const ipViewers = Number(status.ipViewers) || 0;
        const ipViewerLimit = Number(status.ipViewerLimit) || 0;
        if (reason === 'IP_LIMIT') {
            return `С вашего IP уже открыто ${ipViewers} из ${ipViewerLimit} трансляций. Закройте лишнюю вкладку — место освободится автоматически.`;
        }
        return `Зал заполнен: смотрят ${viewers} из ${viewerLimit}. Вы в очереди — место освободится, когда кто-то выйдет.`;
    }

    function renderCounts(status) {
        const parts = [];
        if (Number(status.viewerLimit) > 0) {
            parts.push(`Зрителей: ${Number(status.viewers) || 0} из ${Number(status.viewerLimit)}`);
        }
        if (Number(status.ipViewerLimit) > 0) {
            parts.push(`С вашего IP: ${Number(status.ipViewers) || 0} из ${Number(status.ipViewerLimit)}`);
        }
        countsNode.textContent = parts.join(' · ');
    }

    function applySettings() {
        siteTitle.textContent = settings.siteTitle;
        document.title = `Очередь в зал — ${settings.siteTitle}`;
    }

    async function check(manual = false) {
        if (loading) return;
        loading = true;
        if (manual) checkBtn.disabled = true;
        try {
            const status = await api('/api/public/stream/status');
            hideBan();
            renderCounts(status);
            if (status.allowed) {
                reasonNode.textContent = 'Место освободилось! Сейчас откроем зал…';
                statusNode.textContent = 'Если этого не произошло, нажмите «Проверить снова».';
                if (!redirectTimer) {
                    redirectTimer = setTimeout(() => {
                        redirectTimer = null;
                        location.replace('/');
                    }, 1200);
                }
            } else {
                if (redirectTimer) {
                    clearTimeout(redirectTimer);
                    redirectTimer = null;
                }
                reasonNode.textContent = reasonText(status);
                statusNode.textContent = 'Страница проверяет свободные места каждые 5 секунд.';
            }
        } catch (err) {
            const ban = banDetailsFromError(err);
            if (ban) {
                showBan(ban);
                reasonNode.textContent = 'Доступ к кинотеатру ограничен.';
                statusNode.textContent = '';
            } else {
                reasonNode.textContent = 'Не удалось проверить свободные места. Попробуйте ещё раз.';
                statusNode.textContent = err && err.message ? err.message : '';
            }
        } finally {
            loading = false;
            checkBtn.disabled = false;
        }
    }

    checkBtn.addEventListener('click', () => {
        if (redirectTimer) {
            clearTimeout(redirectTimer);
            redirectTimer = null;
        }
        check(true);
    });
    banRefreshBtn.addEventListener('click', () => location.reload());

    (async function init() {
        try {
            const state = await api('/api/public/state');
            settings = { ...settings, ...(state.settings || {}) };
            applySettings();
        } catch (err) {
            const ban = banDetailsFromError(err);
            if (ban) showBan(ban);
        }
        applySettings();
        await check();
        setInterval(() => check(false), 5000);
    })();
})();
