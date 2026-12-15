const DB_NAME = 'f1stories-author-drafts';
const STORE = 'drafts';
const metadataFields = [
    'author',
    'category',
    'categories',
    'tags',
    'title',
    'excerpt',
    'sources',
    'corrections',
    'updatedDateISO',
    'debriefSeason',
    'debriefRound',
    'debriefLocation',
    'homeImage',
];

function failure(code, message, cause) {
    const error = new Error(message);
    error.code = code;
    error.cause = cause;
    return error;
}

function storageError(error) {
    return failure(
        error && error.name === 'QuotaExceededError' ? 'quota' : 'storage',
        error && error.name === 'QuotaExceededError'
            ? 'Ο χώρος του browser γέμισε. Ελευθέρωσε χώρο και δοκίμασε ξανά. Το πρόχειρο δεν αποθηκεύτηκε.'
            : 'Δεν ήταν δυνατή η πρόσβαση στα τοπικά πρόχειρα. Δοκίμασε ξανά χωρίς να καθαρίσεις τα δεδομένα του ιστοτόπου.',
        error
    );
}

// Explicit fields keep credentials and unrelated editor/session objects out of IndexedDB.
function record(input, previous) {
    if (input.needsEditorialReview !== undefined && typeof input.needsEditorialReview !== 'boolean') {
        throw failure('corrupt', 'Το πρόχειρο περιέχει μη έγκυρη επιλογή συντακτικού ελέγχου.');
    }
    const now = new Date().toISOString();
    const metadata = {};
    metadataFields.forEach(key => {
        if (input.metadata && typeof input.metadata[key] === 'string') metadata[key] = input.metadata[key];
    });
    function image(value) {
        if (!value) return null;
        if (!(value.blob instanceof Blob)) throw failure('corrupt', 'Το πρόχειρο περιέχει μη έγκυρη εικόνα.');
        return {
            blob: value.blob,
            name: String(value.name || 'image.webp'),
            type: value.blob.type,
            width: Number(value.width) || 0,
            height: Number(value.height) || 0,
        };
    }
    const result = {
        version: 1,
        id: previous ? previous.id : globalThis.crypto.randomUUID(),
        createdAt: previous ? previous.createdAt : now,
        updatedAt: now,
        title: String(input.title || ''),
        author: String(input.author || ''),
        category: String(input.category || ''),
        tags: String(input.tags || ''),
        text: String(input.text || ''),
        metadata,
        hero: image(input.hero),
        banner: image(input.banner),
        images: (input.images || []).map(image),
        // The ordered array is the marker map: slot 3 corresponds to the first marker, etc.
        editor: {
            step: Math.max(0, Math.min(4, Number(input.editor && input.editor.step) || 0)),
            device: input.editor && input.editor.device === 'phone' ? 'phone' : 'desktop',
            selectionStart: Number(input.editor && input.editor.selectionStart) || 0,
            selectionEnd: Number(input.editor && input.editor.selectionEnd) || 0,
        },
    };
    if (input.needsEditorialReview) result.needsEditorialReview = true;
    return result;
}

function validate(value) {
    if (
        !value ||
        value.version !== 1 ||
        typeof value.id !== 'string' ||
        !value.id ||
        !['createdAt', 'updatedAt'].every(key => Number.isFinite(Date.parse(value[key]))) ||
        !['title', 'author', 'category', 'tags', 'text'].every(key => typeof value[key] === 'string') ||
        !Array.isArray(value.images) ||
        value.images.some(image => !image) ||
        !value.metadata ||
        typeof value.metadata !== 'object' ||
        Array.isArray(value.metadata) ||
        !value.editor ||
        typeof value.editor !== 'object' ||
        Array.isArray(value.editor)
    ) {
        throw failure(
            'corrupt',
            'Αυτό το πρόχειρο δεν μπορεί να ανοιχτεί: τα αποθηκευμένα δεδομένα δεν είναι έγκυρα. Μπορείς να το διαγράψεις από τη λίστα.'
        );
    }
    record(value, value); // Validate every Blob before touching the current editor.
    return value;
}

function open() {
    return new Promise((resolve, reject) => {
        if (!globalThis.indexedDB || !globalThis.crypto || !globalThis.crypto.randomUUID) {
            reject(
                failure(
                    'unsupported',
                    'Ο browser δεν υποστηρίζει τοπικά πρόχειρα. Χρησιμοποίησε έναν σύγχρονο browser.'
                )
            );
            return;
        }
        let request;
        try {
            request = globalThis.indexedDB.open(DB_NAME, 1);
        } catch (error) {
            reject(storageError(error));
            return;
        }
        request.onupgradeneeded = () => {
            request.result.createObjectStore(STORE, { keyPath: 'id' });
        };
        request.onerror = () => {
            reject(storageError(request.error));
        };
        request.onblocked = () => {
            reject(failure('blocked', 'Κλείσε τις άλλες καρτέλες του συντάκτη και δοκίμασε ξανά.'));
        };
        request.onsuccess = () => {
            resolve(request.result);
        };
    });
}

async function transaction(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
        let result;
        let tx;
        let actionError;
        try {
            tx = db.transaction(STORE, mode);
            action(
                tx.objectStore(STORE),
                value => {
                    result = value;
                },
                error => {
                    actionError = error;
                    tx.abort();
                }
            );
        } catch (error) {
            db.close();
            reject(storageError(error));
            return;
        }
        tx.oncomplete = () => {
            db.close();
            resolve(result);
        };
        tx.onabort = tx.onerror = () => {
            db.close();
            reject(actionError || storageError(tx.error));
        };
    });
}

export async function save(input, id) {
    record(input, { id: 'validation', createdAt: new Date().toISOString() }); // Validate before asynchronous request callbacks; open() checks browser support.
    // Read and write in one transaction so an update cannot become a duplicate draft.
    return transaction('readwrite', (store, done, fail) => {
        function put(previous) {
            if (id && !previous) {
                store.transaction.abort();
                return;
            }
            const value = record(input, previous);
            store.put(value);
            done(value);
        }
        if (!id) put(null);
        else {
            const request = store.get(id);
            request.onsuccess = () => {
                try {
                    put(request.result);
                } catch (error) {
                    fail(error && error.code === 'corrupt' ? error : storageError(error));
                }
            };
        }
    });
}

export async function get(id) {
    const value = await transaction('readonly', (store, done) => {
        const request = store.get(id);
        request.onsuccess = () => {
            done(request.result);
        };
    });
    return validate(value);
}

export async function list() {
    const values = await transaction('readonly', (store, done) => {
        const request = store.getAll();
        request.onsuccess = () => {
            done(request.result);
        };
    });
    return values
        .map(value => {
            try {
                validate(value);
                return value;
            } catch (_) {
                return { id: value.id, corrupt: true, title: 'Μη αναγνώσιμο πρόχειρο', updatedAt: '' };
            }
        })
        .sort(
            (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || String(a.id).localeCompare(String(b.id))
        );
}

export async function remove(id) {
    return transaction('readwrite', store => {
        store.delete(id);
    });
}

export async function requestPersistence() {
    try {
        return Boolean(
            globalThis.navigator.storage &&
            globalThis.navigator.storage.persist &&
            (await globalThis.navigator.storage.persist())
        );
    } catch (_) {
        return false;
    }
}
