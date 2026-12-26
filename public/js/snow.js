(function (global) {
    'use strict';

    const ITD = global.ITD || {};

    const DENSITY_DIVISOR = 22000;
    const MIN_PARTICLES = 30;
    const MAX_PARTICLES = 140;
    const FADE_IN_SECONDS = 1.8;
    const WIND_SPEED = 6;
    const MAX_DELTA = 0.05;
    const RETRY_MS = 10000;

    const state = {
        enabled: true,
        sessionActive: false,
        ready: false,
        reduced: false,
        particles: [],
        target: 0,
        w: 0,
        h: 0,
        dpr: 1,
        canvas: null,
        ctx: null,
        rafId: null,
        lastTs: 0,
        spawnAcc: 0
    };

    let resizeTimer = null;
    let retryTimer = null;
    let socket = null;

    function targetCount(w, h) {
        if (!(w > 0) || !(h > 0)) return 0;
        const raw = Math.round((w * h) / DENSITY_DIVISOR);
        return Math.max(MIN_PARTICLES, Math.min(MAX_PARTICLES, raw));
    }

    function shouldSpawn() {
        return state.ready && state.enabled && !state.sessionActive && !state.reduced;
    }

    function ensureCanvas() {
        if (state.canvas) return Boolean(state.ctx);
        if (!document.body) return false;
        const canvas = document.createElement('canvas');
        canvas.className = 'snow-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.display = 'none';
        document.body.appendChild(canvas);
        state.canvas = canvas;
        state.ctx = canvas.getContext('2d');
        return Boolean(state.ctx);
    }

    function updateSize() {
        const w = Math.max(0, Math.round(Number(global.innerWidth) || 0));
        const h = Math.max(0, Math.round(Number(global.innerHeight) || 0));
        const dpr = Math.min(Number(global.devicePixelRatio) || 1, 2);
        state.w = w;
        state.h = h;
        state.dpr = dpr;
        state.target = targetCount(w, h);
        const canvas = state.canvas;
        if (!canvas || !state.ctx) return;
        const pxW = Math.max(1, Math.round(w * dpr));
        const pxH = Math.max(1, Math.round(h * dpr));
        if (canvas.width !== pxW) canvas.width = pxW;
        if (canvas.height !== pxH) canvas.height = pxH;
        state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (const p of state.particles) {
            if (p.x < -12 || p.x > w + 12) p.x = Math.random() * w;
        }
    }

    function spawnParticle() {
        const r = 1.2 + Math.random() * 1.8;
        state.particles.push({
            x: Math.random() * state.w,
            y: -r - Math.random() * 12,
            r,
            vy: 22 + Math.random() * 48,
            amp: 6 + Math.random() * 16,
            freq: 0.5 + Math.random() * 0.9,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.45 + Math.random() * 0.5
        });
    }

    function draw() {
        const ctx = state.ctx;
        ctx.clearRect(0, 0, state.w, state.h);
        ctx.fillStyle = '#ffffff';
        const particles = state.particles;
        for (let i = 0; i < particles.length; i += 1) {
            const p = particles[i];
            ctx.globalAlpha = p.alpha;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    }

    function hideCanvas() {
        if (!state.canvas) return;
        if (state.ctx) state.ctx.clearRect(0, 0, state.w, state.h);
        state.canvas.style.display = 'none';
    }

    function stopLoop() {
        if (state.rafId !== null) {
            global.cancelAnimationFrame(state.rafId);
            state.rafId = null;
        }
        state.lastTs = 0;
    }

    function startLoop() {
        if (state.rafId !== null) return;
        state.lastTs = 0;
        state.rafId = global.requestAnimationFrame(frame);
    }

    function frame(ts) {
        state.rafId = null;
        if (!state.ctx || state.w <= 0 || state.h <= 0) {
            hideCanvas();
            return;
        }
        const now = typeof ts === 'number' ? ts : performance.now();
        let dt = state.lastTs ? (now - state.lastTs) / 1000 : 0;
        state.lastTs = now;
        if (!(dt > 0)) dt = 0;
        if (dt > MAX_DELTA) dt = MAX_DELTA;

        const spawning = shouldSpawn();
        if (spawning) {
            state.spawnAcc += (state.target / FADE_IN_SECONDS) * dt;
            let guard = 0;
            while (state.spawnAcc >= 1 && state.particles.length < state.target && guard < 32) {
                spawnParticle();
                state.spawnAcc -= 1;
                guard += 1;
            }
            if (state.spawnAcc > 1) state.spawnAcc = 0;
        } else {
            state.spawnAcc = 0;
        }

        const particles = state.particles;
        const stopAccel = spawning ? 0 : 180;
        for (let i = particles.length - 1; i >= 0; i -= 1) {
            const p = particles[i];
            if (stopAccel) p.vy += stopAccel * dt;
            p.y += p.vy * dt;
            p.phase += p.freq * dt;
            p.x += Math.sin(p.phase) * p.amp * dt + WIND_SPEED * dt;
            if (p.x < -12) p.x = state.w + 12;
            else if (p.x > state.w + 12) p.x = -12;
            if (p.y - p.r > state.h) particles.splice(i, 1);
        }

        draw();

        if (!spawning && particles.length === 0) {
            hideCanvas();
            state.lastTs = 0;
            return;
        }
        state.rafId = global.requestAnimationFrame(frame);
    }

    function sync() {
        const spawning = shouldSpawn();
        if (spawning) {
            if (!ensureCanvas()) return;
            updateSize();
            if (state.w <= 0 || state.h <= 0) {
                hideCanvas();
                stopLoop();
                return;
            }
            if (state.canvas.style.display === 'none') state.canvas.style.display = 'block';
            startLoop();
            return;
        }
        if (state.particles.length > 0 && state.ctx) {
            startLoop();
            return;
        }
        stopLoop();
        hideCanvas();
    }

    function onResize() {
        if (!state.canvas) {
            if (shouldSpawn()) sync();
            return;
        }
        updateSize();
        if (state.w <= 0 || state.h <= 0) {
            hideCanvas();
            stopLoop();
            return;
        }
        if (state.particles.length > 0 || shouldSpawn()) {
            if (state.canvas.style.display === 'none' && shouldSpawn()) {
                state.canvas.style.display = 'block';
            }
            startLoop();
        } else {
            stopLoop();
            hideCanvas();
        }
    }

    function scheduleResize() {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(onResize, 60);
    }

    async function refresh() {
        clearTimeout(retryTimer);
        retryTimer = null;
        let data;
        try {
            if (typeof ITD.api === 'function') {
                data = await ITD.api('/api/public/state');
            } else {
                const res = await fetch('/api/public/state', { credentials: 'include' });
                if (!res.ok) {
                    const error = new Error(`HTTP ${res.status}`);
                    error.status = res.status;
                    throw error;
                }
                data = await res.json();
            }
        } catch (err) {
            if (err && err.status === 403) return;
            if (!retryTimer) retryTimer = setTimeout(refresh, RETRY_MS);
            return;
        }
        const settings = data && data.settings;
        state.enabled = !settings || settings.snowEnabled !== false;
        state.sessionActive = Boolean(data && data.playback && data.playback.active);
        state.ready = true;
        sync();
    }

    function connectSocket() {
        if (typeof global.io !== 'function' || typeof ITD.socketIo !== 'function') return;
        try {
            socket = ITD.socketIo();
        } catch {
            socket = null;
            return;
        }
        socket.on('playback:state', (snapshot) => {
            state.sessionActive = Boolean(snapshot && snapshot.active);
            sync();
        });
        socket.on('settings:updated', (next) => {
            if (!next) return;
            state.enabled = next.snowEnabled !== false;
            sync();
        });
        socket.on('connect', () => {
            refresh();
        });
        socket.connect();
    }

    function init() {
        const reducedQuery =
            typeof global.matchMedia === 'function' ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;
        state.reduced = Boolean(reducedQuery && reducedQuery.matches);
        if (reducedQuery && typeof reducedQuery.addEventListener === 'function') {
            reducedQuery.addEventListener('change', (event) => {
                state.reduced = Boolean(event.matches);
                sync();
            });
        }
        global.addEventListener('resize', scheduleResize);
        global.addEventListener('orientationchange', () => setTimeout(onResize, 150));
        if (global.visualViewport) {
            global.visualViewport.addEventListener('resize', scheduleResize);
            global.visualViewport.addEventListener('scroll', scheduleResize);
        }
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) onResize();
        });
        connectSocket();
        refresh();
    }

    global.ITDSnow = {
        setEnabled(value) {
            state.enabled = Boolean(value);
            sync();
        },
        setSessionActive(value) {
            state.sessionActive = Boolean(value);
            sync();
        },
        refresh,
        getState() {
            return {
                ready: state.ready,
                enabled: state.enabled,
                sessionActive: state.sessionActive,
                spawning: shouldSpawn(),
                reduced: state.reduced,
                count: state.particles.length,
                target: state.target,
                width: state.w,
                height: state.h,
                dpr: state.dpr,
                running: state.rafId !== null
            };
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window);
