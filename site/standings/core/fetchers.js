// Key responses by full URL so tabs can reuse the same request across sessions.
// The cache reads older sessionStorage entries into IndexedDB on demand.

import { cacheGet, cacheSet } from './cache.js';

const FETCH_CACHE_PREFIX = 'f1s-standings:';
const FETCH_CACHE_TTL = 60 * 60 * 1000;
const inFlight = new Map();

function performNoCacheFetch(url, timeoutMs) {
    // Revalidate local snapshots on every read while allowing unchanged bodies to return 304.
    const local = window.location && new URL(url, window.location.href).origin === window.location.origin;
    return fetchJSONWithTimeout(url, timeoutMs, { cache: local ? 'no-cache' : 'no-store' });
}

export function readCachedResponse(url) {
    return cacheGet(FETCH_CACHE_PREFIX + url, FETCH_CACHE_TTL)
        .then(function (cached) {
            return cached == null ? null : cached;
        })
        .catch(function () {
            return null;
        });
}

export function writeCachedResponse(url, data) {
    return cacheSet(FETCH_CACHE_PREFIX + url, data).catch(function () {});
}

export function fetchJSONWithTimeout(url, timeoutMs, fetchOptions) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    const options = fetchOptions ? Object.assign({}, fetchOptions) : {};
    if (controller) {
        timer = window.setTimeout(
            function () {
                controller.abort();
            },
            typeof timeoutMs === 'number' ? timeoutMs : 8000
        );
        if (!options.signal) options.signal = controller.signal;
    }

    return fetch(url, options)
        .then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        })
        .finally(function () {
            if (timer) window.clearTimeout(timer);
        });
}

export function fetchJSONNoCache(url, timeoutMs) {
    if (inFlight.has(url)) return inFlight.get(url);
    const request = performNoCacheFetch(url, timeoutMs).finally(function () {
        inFlight.delete(url);
    });
    inFlight.set(url, request);
    return request;
}

export function fetchJSON(url) {
    if (inFlight.has(url)) return inFlight.get(url);
    const request = readCachedResponse(url)
        .then(function (cached) {
            if (cached != null) return cached;

            return performNoCacheFetch(url).then(function (data) {
                return writeCachedResponse(url, data).then(function () {
                    return data;
                });
            });
        })
        .finally(function () {
            inFlight.delete(url);
        });
    inFlight.set(url, request);
    return request;
}

export function delay(ms) {
    return new Promise(function (resolve) {
        window.setTimeout(resolve, ms);
    });
}

// Retries only on rate-limit (HTTP 429) or aborted fetches, up to 2 extra
// attempts with 350ms * (attempt+1) backoff. Anything else rethrows so the
// caller can render an error card.
export function fetchJSONWithRetry(url, attempt) {
    return fetchJSON(url).catch(function (error) {
        const message = error && error.message ? error.message : String(error);
        if ((message.indexOf('HTTP 429') !== -1 || message.indexOf('AbortError') !== -1) && attempt < 2) {
            return delay(350 * (attempt + 1)).then(function () {
                return fetchJSONWithRetry(url, attempt + 1);
            });
        }
        throw error;
    });
}

export function fetchJSONNoCacheWithRetry(url, attempt, timeoutMs) {
    return fetchJSONNoCache(url, timeoutMs).catch(function (error) {
        const message = error && error.message ? error.message : String(error);
        if ((message.indexOf('HTTP 429') !== -1 || message.indexOf('AbortError') !== -1) && attempt < 2) {
            return delay(350 * (attempt + 1)).then(function () {
                return fetchJSONNoCacheWithRetry(url, attempt + 1, timeoutMs);
            });
        }
        throw error;
    });
}

export function chunkArray(items, size) {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
}

// OpenF1 accepts at most ~8 session_key= query params per call, so tabs that
// pull cross-session data (qualifying drivers+results, lap1 gains, tyre pace)
// fan out in chunks of 8 with a 120ms gap to stay under the rate limit.
export function fetchOpenF1BySessionKeys(baseUrl, endpoint, sessionKeys, extraQuery) {
    if (!sessionKeys || !sessionKeys.length) return Promise.resolve([]);

    const chunks = chunkArray(sessionKeys, 8);
    let results = [];

    return chunks
        .reduce(function (chain, keys, index) {
            return chain
                .then(function () {
                    let query = keys
                        .map(function (sessionKey) {
                            return 'session_key=' + encodeURIComponent(sessionKey);
                        })
                        .join('&');
                    if (extraQuery) query += '&' + extraQuery;

                    return fetchJSONWithRetry(baseUrl + '/' + endpoint + '?' + query, 0)
                        .then(function (chunk) {
                            results = results.concat(chunk || []);
                        })
                        .catch(function (error) {
                            const message = error && error.message ? error.message : String(error);
                            if (message.indexOf('HTTP 429') !== -1 || message.indexOf('AbortError') !== -1) {
                                console.warn('Skipping OpenF1 ' + endpoint + ' chunk after retries: ' + message);
                                return;
                            }
                            throw error;
                        });
                })
                .then(function () {
                    if (index < chunks.length - 1) return delay(120);
                });
        }, Promise.resolve())
        .then(function () {
            return results;
        });
}

// OpenF1 location fan-outs need tighter chunking plus no-store retries:
// location sometimes returns HTTP 422 for large driver groups or stale slices,
// so we split by driver_number and retry narrower windows before giving up.
export function fetchOpenF1ByDriverNumbers(baseUrl, endpoint, sessionKey, driverNumbers, extraQuery) {
    if (!sessionKey || !driverNumbers || !driverNumbers.length) return Promise.resolve([]);

    const chunks = chunkArray(driverNumbers.map(String), endpoint === 'location' ? 4 : 8);
    let results = [];
    const delayMs = endpoint === 'location' ? 180 : 120;
    const loader =
        endpoint === 'location'
            ? function (targetURL) {
                  return fetchJSONNoCacheWithRetry(targetURL, 0, 18000);
              }
            : function (targetURL) {
                  return fetchJSONWithRetry(targetURL, 0);
              };

    function fetchDriverChunk(numbers, singleRetryCount) {
        let query =
            'session_key=' +
            encodeURIComponent(sessionKey) +
            '&' +
            numbers
                .map(function (driverNumber) {
                    return 'driver_number=' + encodeURIComponent(driverNumber);
                })
                .join('&');
        if (extraQuery) query += '&' + extraQuery;

        return loader(baseUrl + '/' + endpoint + '?' + query).catch(function (error) {
            const message = error && error.message ? error.message : String(error);
            if (endpoint === 'location' && message.indexOf('HTTP 422') !== -1) {
                if (numbers.length > 1) {
                    const midpoint = Math.ceil(numbers.length / 2);
                    return fetchDriverChunk(numbers.slice(0, midpoint)).then(function (left) {
                        return delay(delayMs)
                            .then(function () {
                                return fetchDriverChunk(numbers.slice(midpoint));
                            })
                            .then(function (right) {
                                return (left || []).concat(right || []);
                            });
                    });
                }

                if ((singleRetryCount || 0) < 1) {
                    return delay(450).then(function () {
                        return fetchDriverChunk(numbers, (singleRetryCount || 0) + 1);
                    });
                }

                console.warn(
                    'Skipping ' +
                        endpoint +
                        ' data for driver ' +
                        numbers[0] +
                        ' in session ' +
                        sessionKey +
                        ': ' +
                        message
                );
                return [];
            }
            throw error;
        });
    }

    return chunks
        .reduce(function (chain, numbers, index) {
            return chain
                .then(function () {
                    return fetchDriverChunk(numbers).then(function (chunk) {
                        results = results.concat(chunk || []);
                    });
                })
                .then(function () {
                    if (index < chunks.length - 1) return delay(delayMs);
                });
        }, Promise.resolve())
        .then(function () {
            return results;
        });
}
