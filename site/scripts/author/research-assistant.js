import { expandCompactPosts } from './article-index.js';

const INDEX_PATH = '/blog-module/blog-index-data.json';
const ARTICLE_PATH = /^\/blog-module\/blog-entries\/[^/?#]+\/article\.html$/;
const FIELDS = [
    ['title', 'Τίτλος', 6],
    ['tags', 'Ετικέτες', 3],
    ['excerpt', 'Περίληψη', 2],
    ['author', 'Συντάκτης', 1],
];
const GENERIC_TAGS = new Set([
    'f1',
    'formula 1',
    'formula1',
    'racing',
    'news',
    'misc',
    'random',
    'gp',
    'grand prix',
    'historical',
    'history',
    'analysis',
    'αναλυση',
]);
const STOP_WORDS = new Set(
    'ο η το οι τα του τησ των τον την τη στο στη στην στον στα στισ στουσ και σε με για απο να θα δεν που ωσ ενα ενασ μια μιασ the a an of in on at and for to vs'.split(
        ' '
    )
);
const fieldCache = new WeakMap();

function normal(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/ς/g, 'σ');
}

function isoDate(value) {
    return (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value.slice(0, 10)).toISOString().slice(0, 10) === value.slice(0, 10)
    );
}

export function decodeIndex(data) {
    if (
        !data ||
        data.v !== 2 ||
        !Array.isArray(data.p) ||
        !Array.isArray(data.a) ||
        !Array.isArray(data.c) ||
        !data.a.every(value => typeof value === 'string') ||
        !data.c.every(globalThis.F1S_TAXONOMY.isPublicCategory) ||
        (data.t !== undefined && (!Array.isArray(data.t) || !data.t.every(value => typeof value === 'string'))) ||
        data.p.length > 10000 ||
        !data.p.every(
            row =>
                Array.isArray(row) &&
                /^[\p{L}\p{N}_-]+$/u.test(row[0]) &&
                typeof row[1] === 'string' &&
                isoDate(row[3]) &&
                Number.isInteger(row[2]) &&
                typeof data.a[row[2]] === 'string' &&
                Array.isArray(row[8]) &&
                row[8].every(i => Number.isInteger(i) && globalThis.F1S_TAXONOMY.isPublicCategory(data.c[i])) &&
                (row[9] === undefined ||
                    (Array.isArray(row[9]) &&
                        row[9].every(
                            tag =>
                                typeof tag === 'string' ||
                                (Number.isInteger(tag) && data.t && typeof data.t[tag] === 'string')
                        )))
        )
    )
        throw new Error('Ο δημόσιος κατάλογος άρθρων δεν έχει έγκυρο σχήμα v2.');
    return expandCompactPosts(data);
}

function words(text) {
    return normal(text)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

function generic(tag) {
    const value = normal(tag).trim();
    return GENERIC_TAGS.has(value) || /^(?:19|20)\d\d(?: season)?$/.test(value);
}

function postFields(post) {
    if (!fieldCache.has(post)) {
        fieldCache.set(post, {
            title: words(post.title),
            excerpt: words(post.excerpt),
            author: words(post.author),
            tags: (post.tags || []).filter(tag => !generic(tag)).flatMap(words),
            titleText: words(post.title).join(' '),
            excerptText: words(post.excerpt).join(' '),
        });
    }
    return fieldCache.get(post);
}

function stemmable(word) {
    return word.length >= 4 && !/\d/.test(word);
}

function wordMatch(list, token) {
    if (list.includes(token)) return 1;
    return stemmable(token) && list.some(word => stemmable(word) && (word.startsWith(token) || token.startsWith(word)))
        ? 0.5
        : 0;
}

export function eligible(posts, today) {
    return posts.filter(
        post =>
            globalThis.F1S_TAXONOMY.isDay(post.date) &&
            post.date <= today &&
            ARTICLE_PATH.test(post.url) &&
            post.url === '/blog-module/blog-entries/' + encodeURIComponent(post.id) + '/article.html'
    );
}

export function search(posts, query) {
    const raw = String(query || '').trim();
    const original = raw.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const tokens = [];
    const shown = {};
    original.forEach(word => {
        const token = normal(word);
        if (!STOP_WORDS.has(token) && !tokens.includes(token)) {
            tokens.push(token);
            shown[token] = word;
        }
    });
    if (!tokens.length) return [];
    const phrase = tokens.length > 1 ? tokens.join(' ') : '';
    const results = [];
    posts.forEach(post => {
        const f = postFields(post);
        const terms = {};
        let score = 0;
        const exactReason =
            normal(raw) === normal(post.id)
                ? 'Ακριβές ID'
                : words(raw).join(' ') === f.titleText
                  ? 'Ακριβής τίτλος'
                  : '';
        if (exactReason) {
            results.push({ post, matched: tokens.length + 1, score: 1000, terms: {}, reason: exactReason });
            return;
        }
        let matched = 0;
        tokens.forEach(token => {
            let best = 0;
            let where = '';
            FIELDS.forEach(field => {
                const value = wordMatch(f[field[0]], token) * field[2];
                if (value > best) {
                    best = value;
                    where = field[1];
                }
            });
            if (best) {
                matched++;
                score += best;
                (terms[where] = terms[where] || []).push(shown[token]);
            }
        });
        if (phrase && (' ' + f.titleText + ' ').includes(' ' + phrase + ' ')) score += 10;
        else if (phrase && (' ' + f.excerptText + ' ').includes(' ' + phrase + ' ')) score += 4;
        if (score <= 0) return;
        const reason = FIELDS.map(field => field[1])
            .filter(label => terms[label])
            .map(label => label + ': ' + terms[label].join(', '))
            .join(' · ');
        results.push({ post, matched, score, terms, reason });
    });
    return results
        .sort(
            (a, b) =>
                b.matched - a.matched ||
                b.score - a.score ||
                String(b.post.date).localeCompare(String(a.post.date)) ||
                String(a.post.id).localeCompare(String(b.post.id))
        )
        .slice(0, 24);
}

export function markdownLink(anchor, post) {
    const text = String(anchor || '').trim();
    if (!text) throw new Error('Επίλεξε φράση στο κείμενο ή γράψε τη στο πεδίο «Φράση συνδέσμου».');
    if (/[[\]\n\r]/.test(text) || text.length > 200)
        throw new Error('Η φράση συνδέσμου πρέπει να είναι μία γραμμή, έως 200 χαρακτήρες, χωρίς αγκύλες [ ].');
    if (!ARTICLE_PATH.test(post.url)) throw new Error('Το άρθρο δεν έχει έγκυρη διεύθυνση.');
    return '[' + text + '](' + post.url + ')';
}

export function attach(panel, toggle) {
    if (!panel || !toggle) return;
    let initialized = false;
    let cachedPosts = null;
    let indexPromise = null;
    let searchRevision = 0;
    let hits = [];
    let question, anchor, status, resultsList, moreBtn, fallback;

    function el(tag, text, cls) {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    }

    function button(text, handler, cls) {
        const node = el('button', text, cls || 'gb-btn gb-btn-sm');
        node.type = 'button';
        node.addEventListener('click', handler);
        return node;
    }

    function message(text) {
        status.textContent = text;
    }

    function editorSelection() {
        const body = document.getElementById('gen-content');
        return body && body.selectionEnd > body.selectionStart
            ? body.value.slice(body.selectionStart, body.selectionEnd).trim()
            : '';
    }

    async function copy(text, doneText, inlineTarget) {
        fallback.hidden = true;
        try {
            if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error();
            await navigator.clipboard.writeText(text);
            if (inlineTarget) inlineTarget.textContent = doneText;
            message(doneText);
        } catch (_) {
            fallback.value = text;
            fallback.hidden = false;
            fallback.focus();
            fallback.select();
            if (inlineTarget) inlineTarget.textContent = 'Επίλεξε και αντέγραψε παρακάτω.';
            message('Το πρόχειρο δεν ήταν διαθέσιμο — επίλεξε και αντέγραψε το κείμενο παρακάτω.');
        }
    }

    function loadIndex() {
        if (cachedPosts) return Promise.resolve(cachedPosts);
        if (!indexPromise) {
            indexPromise = (async () => {
                const controller = typeof AbortController === 'function' ? new AbortController() : null;
                const timer = controller && setTimeout(() => controller.abort(), 15000);
                try {
                    const response = await fetch(INDEX_PATH, {
                        credentials: 'omit',
                        redirect: 'error',
                        signal: controller ? controller.signal : undefined,
                    });
                    if (!response.ok) throw new Error('HTTP ' + response.status);
                    const raw = await response.json();
                    cachedPosts = eligible(decodeIndex(raw), globalThis.F1S_TAXONOMY.athensDay());
                    return cachedPosts;
                } catch (error) {
                    indexPromise = null;
                    throw error;
                } finally {
                    if (timer) clearTimeout(timer);
                }
            })();
        }
        return indexPromise;
    }

    function renderMore() {
        const start = resultsList.children.length;
        hits.slice(start, start + 8).forEach(hit => {
            const post = hit.post;
            const row = el('li', null, 'gb-research-result');
            const heading = el('h3');
            const link = el('a', post.title);
            link.href = post.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            heading.appendChild(link);
            row.appendChild(heading);

            const meta = [post.categories.join(', '), post.date, post.author].filter(Boolean).join(' · ');
            row.appendChild(el('p', meta, 'gb-hint'));
            if (post.excerpt) row.appendChild(el('p', post.excerpt, 'gb-research-excerpt'));
            if (hit.reason) row.appendChild(el('p', hit.reason, 'gb-hint'));

            const actions = el('div', null, 'gb-research-item-actions');
            const feedback = el('span', '', 'gb-hint');
            feedback.setAttribute('role', 'status');
            actions.append(
                button('Αντιγραφή Markdown', () => {
                    const phrase = anchor.value.trim() || editorSelection();
                    try {
                        copy(markdownLink(phrase, post), 'Αντιγράφηκε σύνδεσμος Markdown.', feedback);
                    } catch (error) {
                        feedback.textContent = error.message;
                        message(error.message);
                        if (!phrase) anchor.focus();
                    }
                }),
                button('Αντιγραφή URL', () => {
                    copy(post.url, 'Αντιγράφηκε το URL.', feedback);
                }),
                feedback
            );
            row.appendChild(actions);
            resultsList.appendChild(row);
        });
        moreBtn.hidden = resultsList.children.length >= hits.length;
    }

    async function runSearch() {
        const revision = ++searchRevision;
        const query = question.value.trim();
        hits = [];
        resultsList.replaceChildren();
        moreBtn.hidden = true;
        fallback.hidden = true;
        if (!query) {
            message('Γράψε λέξεις-κλειδιά, τίτλο, συντάκτη ή ID.');
            question.focus();
            return;
        }
        message('Αναζήτηση…');
        try {
            const posts = await loadIndex();
            if (revision !== searchRevision) return;
            hits = search(posts, query);
            renderMore();
            message(
                hits.length
                    ? hits.length === 1
                        ? '1 σχετικό άρθρο.'
                        : hits.length + ' σχετικά άρθρα.'
                    : 'Δεν βρέθηκαν άρθρα. Δοκίμασε λιγότερες ή διαφορετικές λέξεις.'
            );
        } catch (error) {
            if (revision === searchRevision) {
                message('Ο κατάλογος άρθρων δεν φορτώθηκε. ' + error.message);
            }
        }
    }

    function initialize() {
        initialized = true;
        const head = el('div', null, 'gb-research-head');
        const heading = el('h2', 'Σχετικά άρθρα');
        heading.id = 'research-heading';
        head.append(heading, button('Κλείσιμο', hide, 'gb-btn gb-btn-sm gb-btn-ghost'));

        const form = el('form', null, 'gb-research-search');
        const qLabel = el('label', 'Αναζήτηση άρθρων', 'gb-sr');
        qLabel.htmlFor = 'research-question';
        question = el('input', null, 'gb-input');
        question.type = 'search';
        question.id = 'research-question';
        question.autocomplete = 'off';
        question.placeholder = 'Τίτλος, ετικέτα, συντάκτης ή ID…';
        const submitBtn = el('button', 'Αναζήτηση', 'gb-btn gb-btn-sm');
        submitBtn.type = 'submit';
        form.append(qLabel, question, submitBtn);
        form.addEventListener('submit', event => {
            event.preventDefault();
            runSearch();
        });
        question.addEventListener('input', () => {
            if (!question.value.trim()) {
                ++searchRevision;
                hits = [];
                resultsList.replaceChildren();
                moreBtn.hidden = true;
                message('');
            }
        });

        const anchorWrap = el('div', null, 'gb-field gb-research-anchor');
        const aLabel = el('label', 'Φράση συνδέσμου (προαιρετικά)', 'gb-label');
        aLabel.htmlFor = 'research-anchor';
        anchor = el('input', null, 'gb-input');
        anchor.type = 'text';
        anchor.id = 'research-anchor';
        anchor.maxLength = 200;
        anchor.autocomplete = 'off';
        anchor.placeholder = 'Ή επίλεξε φράση μέσα στο κείμενο';
        anchorWrap.append(aLabel, anchor);

        status = el('p', '', 'gb-hint');
        status.id = 'research-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');

        resultsList = el('ol', null, 'gb-research-results');
        moreBtn = button('Περισσότερα αποτελέσματα', renderMore);
        moreBtn.hidden = true;

        const fallbackLabel = el('label', 'Κείμενο για χειροκίνητη αντιγραφή', 'gb-sr');
        fallbackLabel.htmlFor = 'research-copy-fallback';
        fallback = el('textarea', null, 'gb-input');
        fallback.id = 'research-copy-fallback';
        fallback.readOnly = true;
        fallback.hidden = true;
        fallback.rows = 3;

        panel.append(head, form, anchorWrap, status, resultsList, moreBtn, fallbackLabel, fallback);
        panel.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                hide();
            }
        });
    }

    function hide() {
        panel.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
    }

    toggle.addEventListener('click', () => {
        if (!panel.hidden) {
            hide();
            return;
        }
        if (!initialized) initialize();
        panel.hidden = false;
        toggle.setAttribute('aria-expanded', 'true');
        question.focus();
    });
}
