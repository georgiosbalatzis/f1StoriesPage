import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { Launcher } from 'chrome-launcher';
import { resolvePublicPath } from '../../build/asset-sources.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let browser, server, origin;

before(async () => {
    server = http.createServer((request, response) => {
        const rel = new URL(request.url, 'http://localhost').pathname.replace(/^\/+/, '');
        const siteRoot = path.join(root, 'site');
        const published = resolvePublicPath(root, rel);
        const siteUnmin = path.resolve(siteRoot, rel).replace(/\.min\.js$/, '.js');
        let file = published;
        if (!fs.existsSync(file) && siteUnmin.startsWith(siteRoot + '/') && rel.startsWith('scripts/author/'))
            file = siteUnmin;
        if (!file.startsWith(root + '/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, {
            'Content-Type':
                {
                    '.js': 'text/javascript',
                    '.css': 'text/css',
                    '.html': 'text/html',
                    '.json': 'application/json',
                    '.woff2': 'font/woff2',
                    '.svg': 'image/svg+xml',
                    '.webp': 'image/webp',
                }[path.extname(file)] || 'application/octet-stream',
        });
        fs.createReadStream(file).pipe(response);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath: Launcher.getInstallations()[0], headless: true });
});

after(async () => {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
});

async function pageFor(t, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    t.after(() => context.close());
    const external = [],
        requests = [],
        authHeaders = [],
        page = await context.newPage();
    page.setDefaultTimeout(7000);
    await context.route('**/*', route => {
        const url = route.request().url();
        if (url.startsWith(origin) || url.startsWith('blob:')) return route.continue();
        external.push(url);
        return route.abort();
    });
    page.on('request', request => {
        const url = request.url();
        if (url.includes('.json') && (url.includes('blog-index-data.json') || url.includes('research'))) {
            requests.push(url);
            if (request.headers().authorization) authHeaders.push(request.headers().authorization);
        }
    });
    await page.addInitScript(() => {
        sessionStorage.setItem('f1stories-gh-token', 'dummy-research-token');
    });
    await page.goto(origin + '/generate.html');
    await page.waitForFunction(() => document.querySelector('[name="gen-author"]'));
    return { page, context, external, requests, authHeaders };
}

async function openFinder(page) {
    await page.waitForFunction(() => !document.getElementById('gen-app').hidden);
    if (await page.locator('.gb-step[data-step="1"]').isVisible())
        await page.locator('.gb-step[data-step="1"]').click();
    else await page.locator('#gen-next').click();
    if (!(await page.locator('#research-notebook').isVisible())) await page.locator('#archive-toggle').click();
    await page.waitForSelector('#research-question');
}

test('single Step 2 button opens/closes the related-articles drawer with keyboard focus and zero startup fetches', async t => {
    const { page, requests, external } = await pageFor(t);
    assert.equal(await page.locator('#research-toggle').count(), 0);
    assert.equal(await page.locator('#archive-toggle').count(), 1);
    assert.deepEqual(requests, []);

    await openFinder(page);
    assert.deepEqual(requests, [], 'opening does not preload the article index');
    assert.equal(await page.locator('#research-question').evaluate(node => node === document.activeElement), true);

    await page.locator('#research-question').fill('Hamilton');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#research-notebook').isVisible(), false);
    assert.equal(await page.locator('#archive-toggle').evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('#archive-toggle').getAttribute('aria-expanded'), 'false');

    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#research-notebook').isVisible(), true);
    assert.equal(await page.locator('#research-question').inputValue(), 'Hamilton');
    assert.equal(await page.locator('.gb-step').count(), 5);
    assert.deepEqual(external, []);
});

test('article search loads the index lazily, recovers on retry, caches results and paginates 8 at a time', async t => {
    const { page, requests } = await pageFor(t);
    await openFinder(page);
    const indexURL = origin + '/blog-module/blog-index-data.json';

    await page.route(indexURL, route => route.fulfill({ status: 503, body: 'Unavailable' }));
    await page.locator('#research-question').fill('BetCast');
    await page.getByRole('button', { name: 'Αναζήτηση', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#research-status').textContent.includes('δεν φορτώθηκε'));

    await page.unroute(indexURL);
    await page.getByRole('button', { name: 'Αναζήτηση', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.gb-research-results li').length > 0);
    const firstCount = await page.locator('.gb-research-results li').count();
    assert.ok(firstCount > 0 && firstCount <= 8);
    assert.match(await page.locator('.gb-research-results').textContent(), /Giannis Poulikidis/);

    const fetches = requests.filter(url => url === indexURL).length;
    await page.locator('#research-question').fill('Ferrari');
    await page.locator('#research-question').press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.gb-research-results li').length === 8);
    assert.equal(requests.filter(url => url === indexURL).length, fetches, 'index is cached for the session');

    const more = page.getByRole('button', { name: 'Περισσότερα αποτελέσματα', exact: true });
    if (await more.isVisible()) {
        await more.click();
        assert.ok((await page.locator('.gb-research-results li').count()) > 8);
    }
});

test('copying URL and Markdown link reads selection without modifying the editor and falls back when clipboard is denied', async t => {
    const { page, external } = await pageFor(t);
    await page.evaluate(() => {
        window.__copied = [];
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async text => {
                    if (window.__denyClipboard) throw new DOMException('Denied', 'NotAllowedError');
                    window.__copied.push(text);
                },
            },
        });
    });

    await openFinder(page);
    const draftBody = 'Η στρατηγική της Ferrari στη Σιγκαπούρη άλλαξε τον αγώνα.';
    await page.locator('#gen-content').fill(draftBody);
    await page.locator('#research-question').fill('BetCast');
    await page.locator('#research-question').press('Enter');
    await page.waitForSelector('.gb-research-results li');

    const first = page.locator('.gb-research-results li').first();
    await first.getByRole('button', { name: 'Αντιγραφή URL', exact: true }).click();
    await page.waitForFunction(() => window.__copied.length === 1);
    const url = await page.evaluate(() => window.__copied[0]);
    assert.match(url, /^\/blog-module\/blog-entries\/[^/]+\/article\.html$/);

    // Without anchor input or selection, nothing is copied and anchor input is focused.
    await first.getByRole('button', { name: 'Αντιγραφή Markdown', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__copied.length), 1);
    assert.equal(await page.locator('#research-anchor').evaluate(node => node === document.activeElement), true);

    // Selecting a phrase in the article body supplies anchor text without altering the body.
    await page.locator('#gen-content').evaluate(node => {
        const start = node.value.indexOf('Σιγκαπούρη');
        node.focus();
        node.setSelectionRange(start, start + 'Σιγκαπούρη'.length);
    });
    await first.getByRole('button', { name: 'Αντιγραφή Markdown', exact: true }).click();
    await page.waitForFunction(() => window.__copied.length === 2);
    assert.equal(await page.evaluate(() => window.__copied[1]), `[Σιγκαπούρη](${url})`);
    assert.equal(await page.locator('#gen-content').inputValue(), draftBody);

    // Explicit anchor input takes precedence over body selection.
    await page.locator('#research-anchor').fill('δείτε την ανάλυση');
    await first.getByRole('button', { name: 'Αντιγραφή Markdown', exact: true }).click();
    await page.waitForFunction(() => window.__copied.length === 3);
    assert.equal(await page.evaluate(() => window.__copied[2]), `[δείτε την ανάλυση](${url})`);

    // Clipboard denial reveals read-only fallback textarea.
    await page.evaluate(() => {
        window.__denyClipboard = true;
    });
    await first.getByRole('button', { name: 'Αντιγραφή URL', exact: true }).click();
    assert.equal(await page.locator('#research-copy-fallback').isVisible(), true);
    assert.equal(await page.locator('#research-copy-fallback').inputValue(), url);
    assert.deepEqual(external, []);
});

test('hostile HTML in index data renders safely as text and search does not dirty drafts or leak credentials', async t => {
    const { page, external, authHeaders } = await pageFor(t);
    await page.route('**/blog-module/blog-index-data.json', route =>
        route.fulfill({
            json: {
                v: 2,
                a: ['<b>Author</b>'],
                c: ['News'],
                t: ['<img src=x onerror="window.__xss=1">'],
                p: [
                    [
                        '20261001G',
                        '<script>window.__xss=1</script>Test',
                        0,
                        '2026-10-01',
                        400,
                        188,
                        '<svg onload="window.__xss=1">',
                        '1 min',
                        [0],
                        [0],
                    ],
                ],
            },
        })
    );

    const beforeStatus = await page.locator('#gen-draft-status').textContent();
    await openFinder(page);
    await page.locator('#research-question').fill('Test');
    await page.locator('#research-question').press('Enter');
    await page.waitForSelector('.gb-research-results li');

    assert.equal(await page.evaluate(() => Boolean(window.__xss)), false);
    assert.match(await page.locator('.gb-research-results').textContent(), /<script>window\.__xss=1<\/script>Test/);
    assert.equal(await page.locator('#gen-draft-status').textContent(), beforeStatus);
    assert.equal(await page.locator('#gen-app').isVisible(), true);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('f1stories-gh-token')), null);
    assert.deepEqual(authHeaders, []);
    assert.deepEqual(external, []);
});

test('layout has no horizontal overflow at 1440px and 390px in dark and light themes', async t => {
    for (const width of [1440, 390]) {
        const { page } = await pageFor(t, width);
        await openFinder(page);
        await page.locator('#research-question').fill('Ferrari');
        await page.locator('#research-question').press('Enter');
        await page.waitForSelector('.gb-research-results li');

        for (const theme of ['dark', 'light']) {
            await page.evaluate(next => {
                document.documentElement.dataset.theme = next;
            }, theme);
            const overflow = await page.evaluate(
                () => document.documentElement.scrollWidth - document.documentElement.clientWidth
            );
            assert.ok(overflow <= 1, `${width}px ${theme}: horizontal overflow ${overflow}px`);
        }
    }
});
