// The GitHub token lives only in this closure. It is never written to
// sessionStorage, localStorage or a cookie, so a reload, another tab, a
// browser-profile copy or any script reading Web Storage cannot recover it.
// Copies written by older versions of the author tools are moved into
// memory once and deleted.

export function isAsciiToken(value) {
    return /^[\x20-\x7E]+$/.test(String(value || ''));
}

function readStorage(storage, key) {
    try {
        return storage.getItem(key) || '';
    } catch (_) {
        return '';
    }
}

function removeStorage(storage, key) {
    try {
        storage.removeItem(key);
    } catch (_) {}
}

// GitHub Pages cannot send frame-ancestors, so a hostile page could frame an
// author tool and overlay it. A framed copy never holds a token.
export function isFramed(host = globalThis) {
    try {
        return host.top !== host.self;
    } catch (_) {
        return true;
    }
}

export function createSessionTokenStore(tokenKey, options = {}) {
    const host = options.window || globalThis;
    const rememberKey = options.rememberKey || `${tokenKey}-remember`;
    let memoryToken = '';

    function purgeStoredCopies() {
        removeStorage(host.sessionStorage, tokenKey);
        removeStorage(host.localStorage, tokenKey);
        removeStorage(host.localStorage, rememberKey);
    }

    function clear() {
        memoryToken = '';
        purgeStoredCopies();
    }

    function get() {
        if (isFramed(host)) return '';
        return memoryToken && isAsciiToken(memoryToken) ? memoryToken : '';
    }

    function set(token) {
        purgeStoredCopies();
        memoryToken = token && isAsciiToken(token) && !isFramed(host) ? String(token) : '';
    }

    // Older versions kept the token in sessionStorage (and before that in
    // localStorage). Take such a copy into memory once, then delete it.
    function adoptStoredToken() {
        const stored = readStorage(host.sessionStorage, tokenKey) || readStorage(host.localStorage, tokenKey);
        purgeStoredCopies();
        if (!memoryToken && stored && isAsciiToken(stored) && !isFramed(host)) memoryToken = stored;
    }

    return { adoptStoredToken, clear, get, set };
}
