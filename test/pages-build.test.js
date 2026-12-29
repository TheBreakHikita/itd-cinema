const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    buildPages,
    normalizeApiBase,
    DEFAULT_API_BASE,
    LEGACY_API_BASE
} = require('../scripts/build-pages');

test('GitHub Pages: сборка статики и config.js с API на 8443', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itd-pages-test-'));
    try {
        assert.equal(normalizeApiBase(LEGACY_API_BASE), DEFAULT_API_BASE);
        assert.equal(normalizeApiBase(''), DEFAULT_API_BASE);
        assert.equal(normalizeApiBase('https://example.test/'), 'https://example.test');

        const result = buildPages(outDir, { apiBase: LEGACY_API_BASE });
        assert.equal(result.apiBase, DEFAULT_API_BASE);

        const index = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
        assert.match(index, /ИТД Cinema/);

        const config = fs.readFileSync(path.join(outDir, 'config.js'), 'utf8');
        assert.match(config, /window\.ITD_CONFIG/);
        assert.ok(config.includes(DEFAULT_API_BASE));
        assert.doesNotMatch(config, /apiBase":"https:\/\/185\.72\.147\.26\.sslip\.io"/);

        for (const [route, marker] of [
            ['admin', /Админ-панель/],
            ['schedule', /Афиша сеансов/],
            ['queue', /Очередь в зал/]
        ]) {
            const file = path.join(outDir, route, 'index.html');
            assert.ok(fs.existsSync(file), `нет ${file}`);
            assert.match(fs.readFileSync(file, 'utf8'), marker);
        }

        assert.ok(fs.existsSync(path.join(outDir, '.nojekyll')));
        assert.ok(fs.existsSync(path.join(outDir, '404.html')));
        assert.ok(fs.existsSync(path.join(outDir, 'js', 'viewer.js')));
        assert.ok(fs.existsSync(path.join(outDir, 'style.css')));
    } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
    }
});
