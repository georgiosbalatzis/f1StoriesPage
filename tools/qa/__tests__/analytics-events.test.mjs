import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'site/scripts/analytics.js'), 'utf8');
const CONSENT_KEY = 'f1stories-cookie-consent-v1';

function boot(pathname = '/', search = '?email=private@example.com&utm_source=weekly', scrollY = 0, options = {}) {
    const listeners = { window: {}, document: {} };
    const timers = new Map();
    const dataLayer = [];
    const stored = new Map();
    const scripts = [];
    if (options.analytics != null) stored.set(CONSENT_KEY, JSON.stringify({ analytics: options.analytics }));
    const location = new URL(`https://f1-stories.gr${pathname}${search}`);
    let timerId = 0;

    const window = {
        location: { href: location.href, origin: location.origin, pathname: location.pathname },
        dataLayer,
        innerHeight: 800,
        pageYOffset: scrollY,
        addEventListener(name, callback) {
            (listeners.window[name] ||= []).push(callback);
        },
        setInterval(callback) {
            const id = ++timerId;
            timers.set(id, callback);
            return id;
        },
        clearInterval(id) {
            timers.delete(id);
        },
    };
    const document = {
        readyState: options.readyState || 'complete',
        cookie: '',
        documentElement: { scrollHeight: 2000, scrollTop: scrollY },
        visibilityState: 'visible',
        head: {
            appendChild(script) {
                scripts.push(script);
            },
        },
        createElement() {
            return {};
        },
        addEventListener(name, callback) {
            (listeners.document[name] ||= []).push(callback);
        },
    };
    const localStorage = {
        getItem(key) {
            if (options.storageUnavailable) throw new Error('Storage unavailable');
            return stored.has(key) ? stored.get(key) : null;
        },
        setItem(key, value) {
            stored.set(key, String(value));
        },
    };

    vm.runInNewContext(SOURCE, { window, document, localStorage, URL, URLSearchParams });

    function click(href, options = {}) {
        const url = new URL(href, location.origin);
        const anchor = {
            href: url.href,
            textContent: options.label || 'Test link',
            getAttribute(name) {
                return name === 'href' ? href : name === 'aria-label' ? null : null;
            },
            hasAttribute(name) {
                return name === 'download' && options.download === true;
            },
            matches() {
                return false;
            },
            closest(selector) {
                return selector === '.share-buttons' && options.share ? anchor : null;
            },
            relList: {
                contains(name) {
                    return name === 'sponsored' && options.sponsored === true;
                },
            },
        };
        const event = {
            defaultPrevented: false,
            button: 0,
            metaKey: false,
            ctrlKey: false,
            shiftKey: false,
            altKey: false,
            target: {
                closest(selector) {
                    return selector === 'a[href]' ? anchor : null;
                },
            },
        };
        listeners.document.click.forEach(callback => callback(event));
    }

    function consent(analytics = true) {
        const value = { ts: Date.now(), essential: true, analytics };
        localStorage.setItem(CONSENT_KEY, JSON.stringify(value));
        listeners.window['f1stories:cookie-consent-changed'].forEach(callback => callback({ detail: value }));
    }

    function events() {
        return dataLayer
            .map(command => Array.from(command))
            .filter(command => command[0] === 'event')
            .map(command => ({ name: command[1], params: command[2] }));
    }

    function load() {
        document.readyState = 'complete';
        (listeners.window.load || []).forEach(callback => callback());
    }

    return { window, document, dataLayer, listeners, timers, click, consent, events, scripts, load };
}

test('opted-in articles queue events while images load and inject analytics once after load', () => {
    const page = boot('/blog-module/blog-entries/20261007G/article.html', '', 0, {
        analytics: true,
        readyState: 'interactive',
    });
    assert.equal(page.scripts.length, 0);
    page.click('/blog-module/blog/');
    page.consent();
    assert.equal(page.events()[0].name, 'internal_page_click');
    assert.equal(page.scripts.length, 0);
    page.load();
    page.consent();
    assert.equal(page.scripts.length, 1);
    assert.match(page.scripts[0].src, /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=/);
    assert.equal(page.dataLayer.filter(command => command[0] === 'config').length, 1);
});

test('article load rechecks revoked consent and still allows a later opt-in', () => {
    const page = boot('/blog-module/blog-entries/20261007G/article.html', '', 0, {
        analytics: true,
        readyState: 'loading',
    });
    page.consent(false);
    page.load();
    assert.equal(page.scripts.length, 0);
    assert.equal(page.window.f1storiesAnalytics.getConsentState().analytics_storage, 'denied');
    page.consent();
    assert.equal(page.scripts.length, 1);
});

test('explicit consent before article load still works when storage cannot be read', () => {
    const page = boot('/blog-module/blog-entries/20261007G/article.html', '', 0, {
        readyState: 'loading',
        storageUnavailable: true,
    });
    page.consent();
    assert.equal(page.scripts.length, 0);
    page.load();
    assert.equal(page.scripts.length, 1);
});

test('loaded articles and other pages keep immediate opted-in analytics; declined articles never inject', () => {
    assert.equal(
        boot('/blog-module/blog-entries/20261007G/article.html', '', 0, { analytics: true }).scripts.length,
        1
    );
    assert.equal(boot('/', '', 0, { analytics: true, readyState: 'loading' }).scripts.length, 1);
    const declined = boot('/blog-module/blog-entries/20261007G/article.html', '', 0, {
        analytics: false,
        readyState: 'loading',
    });
    declined.load();
    assert.equal(declined.scripts.length, 0);
});

test('click analytics stays consent-gated and records safe internal and outbound fields', () => {
    const page = boot();
    page.click('/blog-module/blog/index.html?email=private@example.com#top');
    page.click('https://balatzis.gr/?contact=private@example.com', { sponsored: true, label: 'Sponsor' });
    assert.equal(page.events().length, 0);

    page.consent();
    page.click('/blog-module/blog/index.html?email=private@example.com#top');
    page.click('https://balatzis.gr/?contact=private@example.com', { sponsored: true, label: 'Sponsor' });
    page.click('https://wa.me/306900000000', { share: true, label: 'WhatsApp' });

    const events = page.events();
    const internal = events.find(event => event.name === 'internal_page_click').params;
    const outbound = events.find(event => event.name === 'outbound_click').params;
    const share = events.find(event => event.name === 'article_share').params;
    assert.equal(internal.link_url, 'https://f1-stories.gr/blog-module/blog/index.html');
    assert.equal(internal.link_path, '/blog-module/blog/index.html');
    assert.equal(outbound.destination_domain, 'balatzis.gr');
    assert.equal(outbound.sponsored, true);
    assert.equal('link_url' in outbound, false);
    assert.equal(share.method, 'whatsapp');

    const config = page.dataLayer.map(command => Array.from(command)).find(command => command[0] === 'config');
    assert.equal(config[2].page_location, 'https://f1-stories.gr/?utm_source=weekly');
});

test('Journal clients receive the actual consent contract, never a boolean analytics property', () => {
    const page = boot('/blog-module/blog/index.html', '');
    assert.equal(page.window.f1storiesAnalytics.getConsentState().analytics_storage, 'denied');
    page.consent();
    assert.equal(page.window.f1storiesAnalytics.getConsentState().analytics_storage, 'granted');
    assert.equal(page.window.f1storiesAnalytics.getConsentState().analytics, undefined);
});

test('article engagement requires consent, 30 visible seconds, and 50% scroll depth', () => {
    const page = boot('/blog-module/blog-entries/20260927G/article.html', '', 600);
    page.listeners.window.scroll.forEach(callback => callback());
    const tick = page.timers.values().next().value;

    for (let i = 0; i < 40; i++) tick();
    assert.equal(page.events().filter(event => event.name === 'article_engaged').length, 0);

    page.consent();
    for (let i = 0; i < 29; i++) tick();
    assert.equal(page.events().filter(event => event.name === 'article_engaged').length, 0);
    tick();

    const engaged = page.events().filter(event => event.name === 'article_engaged');
    assert.equal(engaged.length, 1);
    assert.equal(engaged[0].params.article_id, '20260927G');
    assert.equal(engaged[0].params.engaged_seconds, 30);
    assert.equal(engaged[0].params.scroll_depth, 50);
});
