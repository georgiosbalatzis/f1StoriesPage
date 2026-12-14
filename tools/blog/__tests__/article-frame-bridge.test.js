const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    setupBetCastFrameBridge,
    setupStandingsFrameBridge,
    setupTelemetryFrameBridge,
} = require('../../../site/blog-module/blog/article-script');

function fixture(
    src = 'https://georgiosbalatzis.github.io/BetCastVisualisation/?embed=1&presentation=article&theme=host'
) {
    const listeners = new Map();
    const observers = [];
    const fallbackLinks = [];
    const parent = { querySelector: () => fallbackLinks[0] || null };
    const frame = {
        src,
        dataset: {},
        style: {
            height: '',
            removed: [],
            removeProperty(name) {
                this.removed.push(name);
            },
        },
        contentWindow: {
            messages: [],
            postMessage(data, origin) {
                this.messages.push({ data, origin });
            },
        },
        parentElement: parent,
        getAttribute(name) {
            return name === 'src' ? this.src : null;
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        insertAdjacentElement(_, link) {
            fallbackLinks.push(link);
        },
    };
    class MutationObserver {
        constructor(callback) {
            this.callback = callback;
            observers.push(this);
        }
        observe() {}
        disconnect() {
            this.disconnected = true;
        }
    }
    const documentElement = {
        theme: 'dark',
        getAttribute() {
            return this.theme;
        },
    };
    const doc = { documentElement, querySelectorAll: () => [frame], createElement: () => ({}) };
    const win = {
        location: { href: 'https://f1-stories.gr/blog-module/blog-entries/example/article.html' },
        MutationObserver,
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        removeEventListener(type) {
            listeners.delete(type);
        },
        setTimeout(callback, _delay, ...args) {
            return setTimeout(() => callback(...args), 100000);
        },
        clearTimeout(timer) {
            clearTimeout(timer);
        },
    };
    const cleanup = setupBetCastFrameBridge({ querySelectorAll: () => [frame] }, doc, win);
    return { cleanup, doc, fallbackLinks, frame, listeners, observers };
}

test('managed BetCast frames request measurement and keep fallback analysis links', () => {
    const { cleanup, frame, fallbackLinks } = fixture();
    assert.equal(frame.dataset.f1sBetcastManaged, 'true');
    assert.equal(frame.contentWindow.messages[0].data.type, 'betcast:measure');
    assert.equal(frame.contentWindow.messages[0].origin, 'https://georgiosbalatzis.github.io');
    assert.equal(fallbackLinks[0].href, 'https://georgiosbalatzis.github.io/BetCastVisualisation/');
    assert.equal(fallbackLinks[0].textContent, 'Άνοιγμα BetCast ↗');
    cleanup();
});

test('host accepts only a matching frame, origin, message shape, and sane integer height', () => {
    const { cleanup, doc, frame, listeners, observers } = fixture();
    const onMessage = listeners.get('message');
    const message = (data, source = frame.contentWindow, origin = 'https://georgiosbalatzis.github.io') =>
        onMessage({ data, source, origin });
    for (const height of [99, 12001, Infinity, 120.5]) message({ type: 'betcast:resize', height });
    message({ type: 'betcast:resize', height: 500, extra: true });
    message({ type: 'betcast:resize', height: 500 }, {}, 'https://georgiosbalatzis.github.io');
    message({ type: 'betcast:resize', height: 500 }, frame.contentWindow, 'https://evil.example');
    assert.equal(frame.style.height, '');
    assert.deepEqual(frame.style.removed, []);

    message({ type: 'betcast:resize', height: 612 });
    assert.equal(frame.style.height, '612px');
    assert.deepEqual(frame.style.removed, ['min-height']);
    assert.equal(frame.dataset.f1sBetcastReady, 'true');
    assert.deepEqual(frame.contentWindow.messages.at(-1), {
        data: { type: 'betcast:theme', theme: 'dark' },
        origin: 'https://georgiosbalatzis.github.io',
    });
    doc.documentElement.theme = 'light';
    observers[1].callback();
    assert.deepEqual(frame.contentWindow.messages.at(-1), {
        data: { type: 'betcast:theme', theme: 'light' },
        origin: 'https://georgiosbalatzis.github.io',
    });
    cleanup();
});

test('unapproved iframe URLs are left outside the managed adapter', () => {
    const { cleanup, frame } = fixture('https://f1-stories.gr/standings/?embed=1');
    assert.equal(frame.dataset.f1sBetcastManaged, undefined);
    assert.equal(frame.contentWindow.messages.length, 0);
    cleanup();
});

function standingsFixture(
    src = 'https://f1-stories.gr/standings/?tab=drivers&focus=drivers-chart&embed=1',
    bridge = setupStandingsFrameBridge
) {
    const listeners = new Map();
    const attrs = {};
    const frame = {
        src,
        dataset: {},
        style: {
            height: '',
            removed: [],
            removeProperty(name) {
                this.removed.push(name);
            },
        },
        contentWindow: {
            messages: [],
            postMessage(data, origin) {
                this.messages.push({ data, origin });
            },
        },
        getAttribute(name) {
            return name === 'src' ? this.src : (attrs[name] ?? null);
        },
        setAttribute(name, value) {
            attrs[name] = value;
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
    };
    class MutationObserver {
        observe() {}
        disconnect() {}
    }
    const win = {
        location: {
            href: 'https://f1-stories.gr/blog-module/blog-entries/example/article.html',
            origin: 'https://f1-stories.gr',
        },
        MutationObserver,
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        removeEventListener(type) {
            listeners.delete(type);
        },
        setTimeout(callback, _delay, ...args) {
            return setTimeout(() => callback(...args), 100000);
        },
        clearTimeout(timer) {
            clearTimeout(timer);
        },
    };
    const cleanup = bridge({ querySelectorAll: () => [frame] }, { documentElement: { getAttribute: () => null } }, win);
    return { cleanup, frame, listeners, attrs };
}

test('standings frames request measurement from their own origin', () => {
    const { cleanup, frame } = standingsFixture();
    assert.equal(frame.dataset.f1sStandingsManaged, 'true');
    assert.deepEqual(frame.contentWindow.messages[0], {
        data: { type: 'f1s-standings:measure' },
        origin: 'https://f1-stories.gr',
    });
    cleanup();
});

test('standings host accepts only a matching frame, origin, message shape, and sane integer height', () => {
    const { cleanup, frame, listeners, attrs } = standingsFixture();
    const onMessage = listeners.get('message');
    const message = (data, source = frame.contentWindow, origin = 'https://f1-stories.gr') =>
        onMessage({ data, source, origin });
    for (const height of [99, 12001, Infinity, 120.5, '500']) message({ type: 'f1s-standings:resize', height });
    message({ type: 'f1s-standings:resize', height: 500, extra: true });
    message({ type: 'f1s-standings:resize', height: 500 }, {});
    message({ type: 'f1s-standings:resize', height: 500 }, frame.contentWindow, 'https://evil.example');
    message({ type: 'betcast:resize', height: 500 });
    assert.equal(frame.style.height, '');
    assert.deepEqual(frame.style.removed, []);

    message({ type: 'f1s-standings:resize', height: 777 });
    assert.equal(frame.style.height, '777px');
    assert.deepEqual(frame.style.removed, ['min-height']);
    assert.equal(frame.dataset.f1sStandingsReady, 'true');
    assert.equal(attrs.scrolling, 'no');
    cleanup();
});

test('standings bridge ignores non-standings, non-embed and foreign-origin frames', () => {
    for (const src of [
        'https://f1-stories.gr/standings/?tab=drivers',
        'https://f1-stories.gr/other/?embed=1',
        'https://evil.example/standings/?embed=1',
        'https://georgiosbalatzis.github.io/BetCastVisualisation/?embed=1',
    ]) {
        const { cleanup, frame } = standingsFixture(src);
        assert.equal(frame.dataset.f1sStandingsManaged, undefined, src);
        assert.equal(frame.contentWindow.messages.length, 0, src);
        cleanup();
    }
});

test('telemetry frames grow and shrink while rejecting spoofed or invalid measurements', () => {
    for (const src of [
        'https://georgiosbalatzis.github.io/f1-telemetry-dashboard/?embed=1',
        'https://f1-stories.gr/telemetry/?embed=1',
    ]) {
        const { cleanup, frame, listeners, attrs } = standingsFixture(src, setupTelemetryFrameBridge);
        const origin = new URL(src).origin;
        assert.equal(frame.dataset.f1sTelemetryManaged, 'true');
        assert.deepEqual(frame.contentWindow.messages[0], { data: { type: 'f1s-telemetry:measure' }, origin });
        assert.deepEqual(frame.contentWindow.messages[1], {
            data: { type: 'f1s-telemetry:theme', theme: 'dark' },
            origin,
        });
        const message = (data, source = frame.contentWindow, eventOrigin = origin) =>
            listeners.get('message')({ data, source, origin: eventOrigin });
        message({ type: 'f1s-telemetry:resize', height: 500 }, {}, origin);
        message({ type: 'f1s-telemetry:resize', height: 500 }, frame.contentWindow, 'https://evil.example');
        for (const height of [99, 12001, Infinity, 120.5, '500']) message({ type: 'f1s-telemetry:resize', height });
        message({ type: 'f1s-telemetry:resize', height: 500, extra: true });
        assert.equal(frame.style.height, '');
        message({ type: 'f1s-telemetry:resize', height: 960 });
        assert.equal(frame.style.height, '960px');
        message({ type: 'f1s-telemetry:resize', height: 320 });
        assert.equal(frame.style.height, '320px');
        assert.equal(frame.dataset.f1sTelemetryReady, 'true');
        assert.equal(attrs.scrolling, 'no');
        cleanup();
    }
});

test('telemetry bridge ignores foreign hosts, other applications and full dashboard pages', () => {
    for (const src of [
        'https://evil.example/f1-telemetry-dashboard/?embed=1',
        'https://georgiosbalatzis.github.io/other/?embed=1',
        'https://f1-stories.gr/telemetry/',
        'https://user:pass@f1-stories.gr/telemetry/?embed=1',
    ]) {
        const { cleanup, frame } = standingsFixture(src, setupTelemetryFrameBridge);
        assert.equal(frame.dataset.f1sTelemetryManaged, undefined, src);
        cleanup();
    }
});

test('standalone and assembled TYRES and Ghost Car embeds follow theme changes', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const vm = require('node:vm');
    const { prepareMain } = await import('../../deploy/assemble.mjs');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p08-theme-'));
    try {
        const original = fs.readFileSync(
            path.join(__dirname, '../../../site/blog-module/blog/article-script.js'),
            'utf8'
        );
        fs.writeFileSync(path.join(root, 'article.js'), original);
        fs.writeFileSync(path.join(root, 'sitemap.xml'), '<urlset></urlset>');
        prepareMain(root);
        for (const [source, urls] of [
            [
                original,
                [
                    'https://georgiosbalatzis.github.io/Tyres/embed/el/',
                    'https://georgiosbalatzis.github.io/ghostcar/?embed=1',
                ],
            ],
            [fs.readFileSync(path.join(root, 'article.js'), 'utf8'), ['/tyres/embed/el/', '/ghostcar/?embed=1']],
        ]) {
            const frames = urls.map(src => ({ src, closest: () => false }));
            let changed;
            const document = {
                documentElement: {
                    theme: 'light',
                    getAttribute() {
                        return this.theme;
                    },
                },
            };
            const articleContent = {
                querySelectorAll(selector) {
                    return frames.filter(frame =>
                        [...selector.matchAll(/src\^="([^"]+)"/g)].some(match => frame.src.startsWith(match[1]))
                    );
                },
            };
            class MutationObserver {
                constructor(callback) {
                    changed = callback;
                }
                observe() {}
            }
            const body = source.slice(
                source.indexOf('    function setupTyreEmbeds()'),
                source.indexOf('    function setupSocialEmbeds()')
            );
            vm.runInNewContext(`${body}\nsetupTyreEmbeds();`, { articleContent, document, MutationObserver });
            assert.ok(frames.every(frame => frame.src.endsWith('#light')));
            document.documentElement.theme = 'dark';
            changed();
            assert.ok(frames.every(frame => frame.src.endsWith('#dark')));
        }
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
