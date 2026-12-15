#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tokenModule from '../../../site/scripts/author/session-token.js';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..', '..');
const TOKEN_PATH = path.join(REPO_ROOT, 'site', 'scripts', 'author', 'session-token.js');
const KEY = 'f1stories-gh-token';

function createStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    const writes = [];
    return {
        writes,
        get size() {
            return values.size;
        },
        getItem(key) {
            return values.has(key) ? values.get(key) : null;
        },
        removeItem(key) {
            values.delete(key);
        },
        setItem(key, value) {
            writes.push(key);
            values.set(key, String(value));
        },
    };
}

function createWindow(sessionStorage, localStorage, { framed = false } = {}) {
    const host = { localStorage, sessionStorage };
    host.self = host;
    host.top = framed ? {} : host;
    return host;
}

function testTokenStaysInMemory() {
    const session = createStorage();
    const local = createStorage();
    const store = tokenModule.createSessionTokenStore(KEY, { window: createWindow(session, local) });

    store.set('github_pat_ascii_token');
    assert.equal(store.get(), 'github_pat_ascii_token');
    assert.equal(session.size, 0, 'token must not be written to sessionStorage');
    assert.equal(local.size, 0, 'token must not be written to localStorage');
    assert.deepEqual([...session.writes, ...local.writes], [], 'no Web Storage writes at all');

    store.clear();
    assert.equal(store.get(), '');
}

function testReloadForgetsToken() {
    const session = createStorage();
    const local = createStorage();
    tokenModule.createSessionTokenStore(KEY, { window: createWindow(session, local) }).set('github_pat_first_page');

    // A new page load gets a fresh store instance over the same storage.
    const reloaded = tokenModule.createSessionTokenStore(KEY, { window: createWindow(session, local) });
    reloaded.adoptStoredToken();
    assert.equal(reloaded.get(), '');
}

function testStoredCopiesAreAdoptedOnceAndDeleted() {
    const session = createStorage({ [KEY]: 'session_copy' });
    const local = createStorage({ [KEY]: 'legacy_copy', [`${KEY}-remember`]: '1' });
    const store = tokenModule.createSessionTokenStore(KEY, { window: createWindow(session, local) });

    store.adoptStoredToken();
    assert.equal(store.get(), 'session_copy', 'the newer sessionStorage copy wins');
    assert.equal(session.getItem(KEY), null);
    assert.equal(local.getItem(KEY), null);
    assert.equal(local.getItem(`${KEY}-remember`), null);

    const legacyOnly = createStorage({ [KEY]: 'legacy_ascii' });
    const legacyStore = tokenModule.createSessionTokenStore(KEY, { window: createWindow(createStorage(), legacyOnly) });
    legacyStore.adoptStoredToken();
    assert.equal(legacyStore.get(), 'legacy_ascii');
    assert.equal(legacyOnly.getItem(KEY), null);
}

function testSetPurgesStoredCopies() {
    const session = createStorage({ [KEY]: 'stale' });
    const local = createStorage({ [KEY]: 'stale', [`${KEY}-remember`]: '1' });
    const store = tokenModule.createSessionTokenStore(KEY, { window: createWindow(session, local) });

    store.set('fresh');
    assert.equal(session.size, 0);
    assert.equal(local.size, 0);
    assert.equal(store.get(), 'fresh');
}

function testInvalidStoredTokenIsDropped() {
    const session = createStorage({ [KEY]: 'bad-token-π' });
    const store = tokenModule.createSessionTokenStore(KEY, { window: createWindow(session, createStorage()) });

    store.adoptStoredToken();
    assert.equal(store.get(), '');
    assert.equal(session.getItem(KEY), null);

    store.set('also-bad-π');
    assert.equal(store.get(), '');
}

function testFramedPageHoldsNoToken() {
    const session = createStorage({ [KEY]: 'stored' });
    const host = createWindow(session, createStorage(), { framed: true });
    const store = tokenModule.createSessionTokenStore(KEY, { window: host });

    assert.equal(tokenModule.isFramed(host), true);
    store.adoptStoredToken();
    assert.equal(store.get(), '');
    assert.equal(session.getItem(KEY), null, 'a framed page still deletes stored copies');
    store.set('github_pat_typed_into_frame');
    assert.equal(store.get(), '');
}

function testAsciiGuard() {
    const host = createWindow(createStorage(), createStorage());
    assert.equal(tokenModule.isAsciiToken('abc_123'), true);
    assert.equal(tokenModule.isAsciiToken('abc-π'), false);
    assert.equal(tokenModule.isFramed(host), false);
}

function testNoWebStorageWritesInSource() {
    const source = fs.readFileSync(TOKEN_PATH, 'utf8');
    assert.doesNotMatch(source, /\.setItem\s*\(/, 'session-token.js must never write Web Storage');
    assert.doesNotMatch(source, /document\.cookie/, 'session-token.js must never use cookies');
}

testTokenStaysInMemory();
testReloadForgetsToken();
testStoredCopiesAreAdoptedOnceAndDeleted();
testSetPurgesStoredCopies();
testInvalidStoredTokenIsDropped();
testFramedPageHoldsNoToken();
testAsciiGuard();
testNoWebStorageWritesInSource();
console.log('author session token tests passed.');
