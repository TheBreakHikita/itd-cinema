'use strict';

const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { HttpError } = require('./errors');

const MAX_INPUT_LENGTH = 4000;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;

function sourceError(message, code = 'BAD_SOURCE_URL', status = 400) {
    return new HttpError(status, code, message);
}

function decodeHtml(value) {
    return String(value || '')
        .replace(/&amp;/gi, '&')
        .replace(/&#0*38;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*34;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>');
}

function parseUrl(raw, { requireHttps = false, label = 'Ссылка' } = {}) {
    const text = String(raw || '').trim();
    if (!text) throw sourceError(`${label} не указана`);
    let url;
    try {
        url = new URL(text);
    } catch {
        throw sourceError(`${label} должна быть корректной ссылкой`);
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw sourceError(`${label} должна начинаться с http:// или https://`);
    }
    if (url.username || url.password) {
        throw sourceError(`${label} не должна содержать логин и пароль`);
    }
    if (requireHttps && url.protocol !== 'https:') {
        throw sourceError('Ссылка на встроенный плеер должна начинаться с https://');
    }
    return url;
}

function normalizeHost(url) {
    return String(url.hostname || '').toLowerCase().replace(/^www\./, '');
}

function isYoutubeUrl(raw) {
    let url;
    try {
        url = new URL(raw);
    } catch {
        return false;
    }
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    const host = normalizeHost(url);
    const path = url.pathname;
    if (host === 'youtu.be') return /^\/[A-Za-z0-9_-]{6,}/.test(path);
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
        if (path === '/watch') return Boolean(url.searchParams.get('v'));
        return /^\/(shorts|live|embed)\/[A-Za-z0-9_-]{6,}/.test(path);
    }
    return false;
}

function isAllohaPlayerUrl(url) {
    const host = normalizeHost(url);
    return url.searchParams.has('token_movie') || (url.searchParams.has('token') && /(^|\.)alloha\.tv$/.test(host));
}

function extractIframeSrc(input) {
    const match = String(input || '').match(
        /<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i
    );
    if (!match) throw sourceError('В коде вставки не найден адрес iframe (src)');
    let src = decodeHtml(match[1] || match[2] || match[3] || '').trim();
    if (src.startsWith('//')) src = `https:${src}`;
    return src;
}

function looksLikeEmbedUrl(url) {
    const path = url.pathname.toLowerCase();
    if (/\/(embed|iframe|player|play|video_ext)(\/|$)/.test(path)) return true;
    for (const key of ['token', 'token_movie', 'autoplay', 'embed', 'iframe', 'player', 'start']) {
        if (url.searchParams.has(key)) return true;
    }
    return false;
}

function cleanFoundUrl(value) {
    return decodeHtml(value)
        .replace(/\\\//g, '/')
        .replace(/[),.;]+$/g, '')
        .trim();
}

function findAllohaPlayerUrl(html) {
    const normalized = decodeHtml(html).replace(/\\\//g, '/');
    const candidates = [];
    const iframeRe = /<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi;
    let match;
    while ((match = iframeRe.exec(normalized))) {
        candidates.push(match[1] || match[2] || match[3] || '');
    }
    const urlRe = /https?:\/\/[^\s"'<>\\]+/gi;
    while ((match = urlRe.exec(normalized))) {
        candidates.push(match[0]);
    }
    for (const candidate of candidates) {
        let url;
        try {
            url = new URL(cleanFoundUrl(candidate));
        } catch {
            continue;
        }
        if (!['http:', 'https:'].includes(url.protocol)) continue;
        if (isAllohaPlayerUrl(url)) return url.href;
    }
    return null;
}

function isPrivateIp(address) {
    const ip = String(address || '').toLowerCase().replace(/%.*$/, '');
    if (net.isIPv4(ip)) {
        const parts = ip.split('.').map(Number);
        if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
            return true;
        }
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
        if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
        if (a === 203 && b === 0 && parts[2] === 113) return true;
        if (a >= 224) return true;
        return false;
    }
    if (net.isIPv6(ip)) {
        if (ip === '::' || ip === '::1') return true;
        const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
        if (mapped) return isPrivateIp(mapped[1]);
        const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (mappedHex) {
            const high = parseInt(mappedHex[1], 16);
            const low = parseInt(mappedHex[2], 16);
            const v4 = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
            return isPrivateIp(v4);
        }
        const first = parseInt(ip.split(':')[0] || '0', 16);
        if ((first & 0xfe00) === 0xfc00) return true;
        if ((first & 0xffc0) === 0xfe80) return true;
        if ((first & 0xff00) === 0xff00) return true;
        return false;
    }
    return true;
}

async function resolvePublicAddresses(hostname) {
    if (net.isIP(hostname)) {
        if (isPrivateIp(hostname)) {
            throw sourceError('Ссылка ведёт на внутренний или служебный адрес', 'SOURCE_PAGE_UNSAFE');
        }
        return [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }];
    }
    let addresses;
    try {
        addresses = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch {
        throw sourceError('Не удалось найти адрес сайта по ссылке', 'SOURCE_PAGE_FETCH_FAILED');
    }
    if (!addresses.length || addresses.some((item) => isPrivateIp(item.address))) {
        throw sourceError('Ссылка ведёт на внутренний или служебный адрес', 'SOURCE_PAGE_UNSAFE');
    }
    return addresses;
}

function requestOnce(url, addresses) {
    return new Promise((resolve, reject) => {
        const isHttps = url.protocol === 'https:';
        const transport = isHttps ? https : http;
        const options = {
            protocol: url.protocol,
            hostname: url.hostname,
            port: url.port || (isHttps ? 443 : 80),
            path: `${url.pathname}${url.search}`,
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; ITDCinema/1.0; +link-preview)',
                Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
                'Accept-Encoding': 'identity'
            },
            lookup: (hostname, lookupOptions, callback) => {
                if (lookupOptions && lookupOptions.all) {
                    callback(null, addresses);
                    return;
                }
                const family = lookupOptions && typeof lookupOptions === 'object' ? lookupOptions.family : lookupOptions;
                const found = addresses.find((item) => !family || item.family === Number(family)) || addresses[0];
                callback(null, found.address, found.family);
            }
        };
        const req = transport.request(options, (res) => {
            const status = Number(res.statusCode) || 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                resolve({ redirect: res.headers.location, status });
                return;
            }
            if (status !== 200) {
                res.resume();
                reject(
                    sourceError(
                        `Страница сайта ответила кодом ${status}. Вставьте ссылку на iframe-плеер или код вставки.`,
                        'SOURCE_PAGE_FETCH_FAILED'
                    )
                );
                return;
            }
            const chunks = [];
            let total = 0;
            res.on('data', (chunk) => {
                total += chunk.length;
                if (total > MAX_PAGE_BYTES) {
                    req.destroy();
                    reject(sourceError('Страница сайта слишком большая для разбора', 'SOURCE_PAGE_TOO_LARGE'));
                    return;
                }
                chunks.push(chunk);
            });
            res.on('end', () => {
                let body = Buffer.concat(chunks);
                const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
                try {
                    if (encoding.includes('gzip')) body = zlib.gunzipSync(body);
                    else if (encoding.includes('deflate')) body = zlib.inflateSync(body);
                } catch {
                    reject(sourceError('Не удалось прочитать страницу сайта', 'SOURCE_PAGE_FETCH_FAILED'));
                    return;
                }
                resolve({ body: body.toString('utf8'), status });
            });
            res.on('error', () => {
                reject(sourceError('Не удалось загрузить страницу сайта', 'SOURCE_PAGE_FETCH_FAILED'));
            });
        });
        req.setTimeout(PAGE_TIMEOUT_MS, () => {
            req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
        });
        req.on('error', () => {
            reject(
                sourceError(
                    'Не удалось загрузить страницу сайта. Вставьте ссылку на iframe-плеер или код вставки.',
                    'SOURCE_PAGE_FETCH_FAILED'
                )
            );
        });
        req.end();
    });
}

async function fetchPublicPage(rawUrl) {
    let current = parseUrl(rawUrl, { label: 'Ссылка на страницу' });
    for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt += 1) {
        const addresses = await resolvePublicAddresses(current.hostname);
        const result = await requestOnce(current, addresses);
        if (!result.redirect) return result.body;
        let next;
        try {
            next = new URL(result.redirect, current);
        } catch {
            throw sourceError('Сайт вернул некорректный адрес перехода', 'SOURCE_PAGE_FETCH_FAILED');
        }
        current = parseUrl(next.href, { label: 'Адрес перехода' });
    }
    throw sourceError('Слишком много перенаправлений на сайте источника', 'SOURCE_PAGE_FETCH_FAILED');
}

function embedResult(url, input) {
    if (url.protocol !== 'https:') {
        throw sourceError('Ссылка на встроенный плеер должна начинаться с https://');
    }
    if (url.username || url.password) {
        throw sourceError('Ссылка на встроенный плеер не должна содержать логин и пароль');
    }
    const provider = isAllohaPlayerUrl(url) ? 'alloha' : 'iframe';
    return {
        sourceType: provider,
        provider,
        url: url.href,
        meta: {
            provider,
            inputUrl: String(input || '').trim(),
            playerUrl: url.href,
            control: 'manual'
        }
    };
}

function detectVk(url) {
    const host = normalizeHost(url);
    if (!['vk.com', 'm.vk.com', 'vkvideo.ru', 'm.vkvideo.ru'].includes(host)) return null;
    const path = url.pathname.toLowerCase();
    if (path.startsWith('/live') || url.searchParams.get('live') === '1') {
        throw sourceError('Прямые эфиры ВК не поддерживаются. Нужна ссылка на обычную запись.', 'LIVE_NOT_SUPPORTED');
    }
    if (/^\/(video|clip)/.test(path) || /^\/video_ext\.php$/.test(path)) {
        return { sourceType: 'vk', provider: 'vk', url: url.href, meta: { provider: 'vk', inputUrl: url.href } };
    }
    throw sourceError('Нужна ссылка на обычное видео ВК (vk.com/video… или vkvideo.ru/video…).');
}

function detectRutube(url) {
    const host = normalizeHost(url);
    if (!['rutube.ru', 'm.rutube.ru'].includes(host)) return null;
    const path = url.pathname.toLowerCase();
    if (path.startsWith('/live')) {
        throw sourceError('Прямые эфиры Rutube не поддерживаются. Нужна ссылка на обычную запись.', 'LIVE_NOT_SUPPORTED');
    }
    if (/^\/(video|play\/embed)\//.test(path)) {
        return { sourceType: 'rutube', provider: 'rutube', url: url.href, meta: { provider: 'rutube', inputUrl: url.href } };
    }
    throw sourceError('Нужна ссылка на обычное видео Rutube (rutube.ru/video/…).');
}

async function detectSource(rawInput) {
    const raw = String(rawInput || '').trim();
    if (!raw) throw sourceError('Вставьте ссылку на видео или код вставки плеера');
    if (raw.length > MAX_INPUT_LENGTH) throw sourceError('Ссылка или код вставки слишком длинные');

    const fromIframe = /<iframe\b/i.test(raw);
    const inputUrl = fromIframe ? extractIframeSrc(raw) : raw;
    const url = parseUrl(inputUrl, { label: fromIframe ? 'Адрес iframe' : 'Ссылка' });

    if (isYoutubeUrl(url.href)) {
        return { sourceType: 'youtube', provider: 'youtube', url: url.href, meta: { provider: 'youtube', inputUrl: url.href } };
    }

    const vk = detectVk(url);
    if (vk) return vk;

    const rutube = detectRutube(url);
    if (rutube) return rutube;

    if (fromIframe) return embedResult(parseUrl(inputUrl, { requireHttps: true, label: 'Адрес iframe' }), raw);
    if (isAllohaPlayerUrl(url)) return embedResult(parseUrl(url.href, { requireHttps: true, label: 'Ссылка на плеер' }), raw);
    if (looksLikeEmbedUrl(url)) return embedResult(parseUrl(url.href, { requireHttps: true, label: 'Ссылка на плеер' }), raw);

    const page = await fetchPublicPage(url);
    const allohaUrl = findAllohaPlayerUrl(page);
    if (allohaUrl) {
        return embedResult(parseUrl(allohaUrl, { requireHttps: true, label: 'Ссылка на плеер Alloha' }), raw);
    }
    return embedResult(parseUrl(url.href, { requireHttps: true, label: 'Ссылка на встроенный плеер' }), raw);
}

module.exports = {
    detectSource,
    isYoutubeUrl,
    isAllohaPlayerUrl,
    extractIframeSrc,
    findAllohaPlayerUrl,
    fetchPublicPage,
    isPrivateIp,
    parseUrl,
    decodeHtml
};
