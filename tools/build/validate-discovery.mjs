import fs from 'node:fs';
import path from 'node:path';
import hubs from '../blog/entities/hubs.js';
import htmlAttributes from '../blog/html-attributes.js';
import collections from '../blog/collections/model.js';
import briefings from '../blog/briefings/model.js';
import journeys from '../blog/journeys/model.js';
import journeyRender from '../blog/journeys/render.js';
import taxonomy from '../../site/blog-module/taxonomy.js';
import { DIST_ROOT, SITE_ORIGIN, toPosix } from './artifact-paths.mjs';

// ── Discovery link graph ─────────────────────────────────
// Read during the one HTML walk: each page's static anchors (for reachability), its NEXT UP stories, its cover-kicker
// topic links and any topic-hub links. Checked once the walk is done.
// Matched against the decoded destination file, so %-encoded paths cannot slip past an approval check.
const ENTITY_FILE = /^blog-module\/blog\/entities\//;
const COLLECTION_FILE = /^blog-module\/blog\/collections\//;
const BRIEFING_FILE = /^blog-module\/blog\/briefing\//;
function anchorPaths(html, relPath) {
    const out = [];
    // The shared tokenizer (comments/raw text skipped, references decoded): approval checks must not miss a link a
    // browser would follow. An href it cannot decode is returned as `unresolved` so the caller fails closed.
    for (const tag of htmlAttributes.tags(html).filter(tag => !tag.close && tag.name === 'a')) {
        const href = (tag.attrs.href || '').trim();
        if (tag.unresolved.includes('href')) {
            out.push({ unresolved: true, path: href, file: '' });
            continue;
        }
        if (!href || href.startsWith('#')) continue;
        let url;
        try {
            url = new URL(href, `${SITE_ORIGIN}/${relPath}`);
        } catch (_) {
            continue;
        }
        if (url.origin !== SITE_ORIGIN) continue;
        let file = url.pathname;
        try {
            file = decodeURIComponent(file);
        } catch (_) {
            /* keep encoded */
        }
        file = file.slice(1);
        out.push({ path: url.pathname, file: !file || file.endsWith('/') ? `${file}index.html` : file });
    }
    return out;
}
export function collectDiscovery(discovery, html, relPath) {
    const all = anchorPaths(html, relPath);
    const anchors = all.filter(anchor => !anchor.unresolved);
    // A <base> would re-target every relative link, and an undecodable href cannot be checked: both fail closed.
    const unresolved = all
        .filter(anchor => anchor.unresolved)
        .map(anchor => `undecodable link ${anchor.path}`)
        .concat(htmlAttributes.tags(html).some(tag => !tag.close && tag.name === 'base') ? ['<base> element'] : []);
    discovery.anchors.set(
        relPath,
        anchors.map(anchor => anchor.file)
    );
    const grid = html.indexOf('<div class="rr-next__grid">');
    const nextUp =
        grid < 0 ? [] : anchorPaths(html.slice(grid, html.indexOf('<div class="article-navigation"', grid)), relPath);
    const kicker = (/<p class="rr-kicker">[^\n]*?<span id="reading-time-value">/.exec(html) || [''])[0];
    const topicBlocks = [
        ...html.matchAll(/<nav class="ed-aside__block" aria-labelledby="ed-topics-title">[\s\S]*?<\/nav>/g),
    ].map(block => anchorPaths(block[0], relPath));
    discovery.pages.set(relPath, {
        nextUp,
        topics: anchorPaths(kicker, relPath).filter(anchor => ENTITY_FILE.test(anchor.file)),
        topicBlocks,
        hubLinks: anchors.filter(anchor => ENTITY_FILE.test(anchor.file)),
        collectionLinks: anchors.filter(anchor => COLLECTION_FILE.test(anchor.file)),
        briefingLinks: anchors.filter(anchor => BRIEFING_FILE.test(anchor.file)),
        unresolved,
        redirect: /<meta[^>]+http-equiv=["']refresh["']/i.test(html),
    });
}
export function newDiscovery() {
    return { anchors: new Map(), pages: new Map() };
}
// Every generated discovery link is a real, published, direct destination; approved hubs only; nothing duplicated
// within one region; every sitemap page reachable from the homepage through static links.
export function validateDiscoveryGraph(
    errors,
    discovery,
    sitemapUrls,
    {
        distRoot = DIST_ROOT,
        approvedFiles = hubs.publicHubFiles(),
        approvedCollectionFiles = collections.publicCollectionFiles(),
        approvedBriefingFiles = briefings.publicBriefingFiles(),
        today = taxonomy.athensDay(),
    } = {}
) {
    const dates = new Map();
    try {
        const data = JSON.parse(fs.readFileSync(path.join(distRoot, 'blog-module/blog-index-data.json'), 'utf8'));
        (data.p || []).forEach(row => dates.set(`blog-module/blog-entries/${row[0]}/article.html`, row[3]));
    } catch (error) {
        errors.push(`discovery graph: cannot read blog-index-data.json (${error.message})`);
    }
    const duplicates = (anchors, label, relPath) => {
        const seen = new Set();
        anchors.forEach(anchor => {
            if (seen.has(anchor.file)) errors.push(`${relPath}: duplicate ${label} link ${anchor.path}`);
            seen.add(anchor.file);
        });
    };
    for (const [relPath, page] of discovery.pages) {
        duplicates(page.nextUp, 'NEXT UP', relPath);
        duplicates(page.topics, 'topic', relPath);
        page.topicBlocks.forEach(block => duplicates(block, 'topic list', relPath));
        for (const anchor of page.nextUp) {
            const date = dates.get(anchor.file);
            if (anchor.file === relPath) errors.push(`${relPath}: NEXT UP links the story itself`);
            else if (!date) errors.push(`${relPath}: NEXT UP links ${anchor.path}, which is not a published story`);
            else if (!taxonomy.isDay(date) || date > today)
                errors.push(`${relPath}: NEXT UP links ${anchor.path}, dated ${date}`);
            else if (discovery.pages.get(anchor.file)?.redirect)
                errors.push(`${relPath}: NEXT UP links the redirect page ${anchor.path}`);
        }
        for (const problem of page.unresolved || [])
            errors.push(`${relPath}: ${problem} cannot be checked against approved destinations`);
        for (const anchor of page.collectionLinks || []) {
            if (!approvedCollectionFiles.has(anchor.file))
                errors.push(`${relPath}: links ${anchor.path}, which is not an approved collection`);
        }
        for (const anchor of page.briefingLinks || []) {
            if (!approvedBriefingFiles.has(anchor.file))
                errors.push(`${relPath}: links ${anchor.path}, which is not an approved briefing`);
        }
        for (const anchor of page.hubLinks) {
            if (!approvedFiles.has(anchor.file))
                errors.push(`${relPath}: links ${anchor.path}, which is not an approved public topic hub`);
        }
    }
    for (const file of approvedFiles) {
        const links = (discovery.anchors.get(file) || []).filter(target =>
            /^blog-module\/blog-entries\/[^/]+\/article\.html$/.test(target)
        );
        if (!links.length) errors.push(`${file}: an approved topic hub must list its stories`);
    }
    // Reachability over static links from the homepage.
    const reached = new Set(['index.html']);
    const queue = ['index.html'];
    while (queue.length)
        for (const next of discovery.anchors.get(queue.shift()) || []) {
            if (!reached.has(next) && discovery.anchors.has(next)) {
                reached.add(next);
                queue.push(next);
            }
        }
    for (const url of sitemapUrls) {
        const pathname = new URL(url).pathname;
        let file = pathname;
        try {
            file = decodeURIComponent(file);
        } catch (_) {
            /* keep encoded */
        }
        file = file.slice(1);
        if (!file || file.endsWith('/')) file += 'index.html';
        if (discovery.anchors.has(file) && !reached.has(file))
            errors.push(`sitemap.xml: ${url} is not reachable from the homepage through static links`);
    }
}

// Compare the public artifact with the editorial selection, including the visible and structured order.
export function validateCollections(
    errors,
    {
        distRoot = DIST_ROOT,
        approvedFiles = collections.publicCollectionFiles(),
        selected,
        sitemapUrls = new Set(),
        today = taxonomy.athensDay(),
    } = {}
) {
    if (!selected) {
        const inputs = collections.loadCollectionInputs();
        selected = collections.selectCollections(inputs.manifest, inputs.articles, { today });
    }
    const eligible = selected.filter(item => item.eligible);
    const prefix = 'blog-module/blog/collections/';
    const actual = [];
    function walkCollections(dir) {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) walkCollections(file);
            else actual.push(path.relative(distRoot, file).split(path.sep).join('/'));
        }
    }
    walkCollections(path.join(distRoot, prefix));
    for (const file of actual) if (!approvedFiles.has(file)) errors.push(`${file}: unapproved collection output`);
    for (const file of approvedFiles)
        if (!actual.includes(file)) errors.push(`${file}: missing approved collection output`);
    const urls = new Set([...approvedFiles].map(file => SITE_ORIGIN + '/' + file.replace(/index\.html$/, '')));
    const sitemapCollections = [...sitemapUrls].filter(url => new URL(url).pathname.startsWith('/' + prefix));
    if (sitemapCollections.length !== urls.size || sitemapCollections.some(url => !urls.has(url)))
        errors.push('sitemap.xml: collection URLs do not match approved output');
    const dates = new Map();
    try {
        const data = JSON.parse(fs.readFileSync(path.join(distRoot, 'blog-module/blog-index-data.json'), 'utf8'));
        (data.p || []).forEach(row => dates.set(row[0], row[3]));
    } catch (error) {
        errors.push(`collections: cannot read blog-index-data.json (${error.message})`);
    }
    const checkPage = (file, expected, articlePage) => {
        if (!actual.includes(file)) return;
        const html = fs.readFileSync(path.join(distRoot, file), 'utf8');
        const canonical = SITE_ORIGIN + '/' + file.replace(/index\.html$/, '');
        if (!htmlAttributes.pageIsIndexable(html, canonical, { direct: true }))
            errors.push(`${file}: invalid canonical or robots policy`);
        // Links inside real <ol> elements (never commented out or raw text), compared as whole URLs (query and fragment
        // included) so a member link must be exactly the article canonical.
        let depth = 0;
        const inLists = [];
        for (const tag of htmlAttributes.tags(html)) {
            if (tag.name === 'ol') depth = Math.max(0, depth + (tag.close ? -1 : 1));
            else if (depth && !tag.close && tag.name === 'a') inLists.push(tag);
        }
        if (inLists.some(tag => tag.unresolved.includes('href'))) errors.push(`${file}: undecodable list link`);
        const visible = inLists
            .map(tag => tag.attrs)
            .map(tag => {
                try {
                    return new URL(tag.href, `${SITE_ORIGIN}/${file}`);
                } catch (_) {
                    return null;
                }
            })
            .filter(
                url =>
                    url &&
                    url.origin === SITE_ORIGIN &&
                    (articlePage
                        ? /^\/blog-module\/blog-entries\/[^/]+\/article\.html$/.test(url.pathname)
                        : url.pathname.startsWith('/' + prefix) && url.pathname !== '/' + prefix)
            )
            .map(url => url.href);
        expected = expected.map(url => new URL(url).href);
        let lists = [];
        for (const match of html.matchAll(
            /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
        )) {
            try {
                const root = JSON.parse(match[1]);
                lists.push(
                    ...(Array.isArray(root['@graph']) ? root['@graph'] : [root]).filter(
                        node => node['@type'] === 'ItemList'
                    )
                );
            } catch (_) {
                errors.push(`${file}: invalid JSON-LD`);
            }
        }
        const structured =
            lists.length === 1 && Array.isArray(lists[0].itemListElement)
                ? lists[0].itemListElement.map((item, i) => (item.position === i + 1 ? item.url || item.item : ''))
                : [];
        if (JSON.stringify(visible) !== JSON.stringify(expected))
            errors.push(`${file}: visible collection order does not match selection`);
        if (JSON.stringify(structured) !== JSON.stringify(expected))
            errors.push(`${file}: ItemList order does not match selection`);
    };
    const index = prefix + 'index.html';
    if (approvedFiles.has(index))
        checkPage(
            index,
            eligible.map(item => SITE_ORIGIN + collections.collectionPath(item.collection.slug)),
            false
        );
    for (const item of eligible) {
        const file = collections.collectionPath(item.collection.slug).slice(1) + 'index.html';
        const expected = item.posts.map(post => hubs.articleUrl(post));
        checkPage(file, expected, true);
        for (const post of item.posts) {
            const date = dates.get(post.id);
            const articleFile = path.join(distRoot, 'blog-module/blog-entries', post.id, 'article.html');
            if (
                !taxonomy.isDay(date) ||
                date > today ||
                !fs.existsSync(articleFile) ||
                !htmlAttributes.pageIsIndexable(fs.readFileSync(articleFile, 'utf8'), hubs.articleUrl(post), {
                    direct: true,
                })
            )
                errors.push(`${file}: member ${post.id} is not a direct published story`);
        }
    }
}

export function validateBriefings(
    errors,
    {
        distRoot = DIST_ROOT,
        selected,
        sitemapUrls = new Set(),
        today = taxonomy.athensDay(),
        approvedFiles = briefings.publicBriefingFiles(undefined, { today }),
    } = {}
) {
    if (!selected) {
        const inputs = briefings.loadBriefingInputs();
        selected = briefings.selectBriefings(inputs.manifest, inputs.articles, { today });
    }
    const eligible = selected.filter(item => item.eligible);
    const digests = selected.map(item => item.edition.review?.contentSha256).filter(Boolean);
    const prefix = 'blog-module/blog/briefing/';
    const actual = [];
    function walkBriefings(dir) {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) walkBriefings(file);
            else actual.push(path.relative(distRoot, file).split(path.sep).join('/'));
        }
    }
    walkBriefings(path.join(distRoot, prefix));
    for (const file of actual) if (!approvedFiles.has(file)) errors.push(`${file}: unapproved briefing output`);
    for (const file of approvedFiles)
        if (!actual.includes(file)) errors.push(`${file}: missing approved briefing output`);
    const urls = new Set([...approvedFiles].map(file => SITE_ORIGIN + '/' + file.replace(/index\.html$/, '')));
    const sitemapBriefings = [...sitemapUrls].filter(url => new URL(url).pathname.startsWith('/' + prefix));
    if (sitemapBriefings.length !== urls.size || sitemapBriefings.some(url => !urls.has(url)))
        errors.push('sitemap.xml: briefing URLs do not match approved output');
    const dates = new Map();
    try {
        const data = JSON.parse(fs.readFileSync(path.join(distRoot, 'blog-module/blog-index-data.json'), 'utf8'));
        (data.p || []).forEach(row => dates.set(row[0], row[3]));
    } catch (error) {
        errors.push(`briefings: cannot read blog-index-data.json (${error.message})`);
    }
    const checkPage = (file, expected, articlePage) => {
        if (!actual.includes(file)) return;
        const html = fs.readFileSync(path.join(distRoot, file), 'utf8');
        if (
            html.includes('briefings.v1.json') ||
            html.includes('"contentSha256"') ||
            digests.some(digest => html.includes(digest))
        )
            errors.push(`${file}: briefing editorial data leaked`);
        const canonical = SITE_ORIGIN + '/' + file.replace(/index\.html$/, '');
        if (!htmlAttributes.pageIsIndexable(html, canonical, { direct: true }))
            errors.push(`${file}: invalid canonical or robots policy`);
        // Links inside real <ol> elements (never commented out or raw text), compared as whole URLs (query and fragment
        // included) so a member link must be exactly the article canonical.
        let depth = 0;
        const inLists = [];
        for (const tag of htmlAttributes.tags(html)) {
            if (tag.name === 'ol') depth = Math.max(0, depth + (tag.close ? -1 : 1));
            else if (depth && !tag.close && tag.name === 'a') inLists.push(tag);
        }
        if (inLists.some(tag => tag.unresolved.includes('href'))) errors.push(`${file}: undecodable list link`);
        const visible = inLists
            .map(tag => tag.attrs)
            .map(tag => {
                try {
                    return new URL(tag.href, `${SITE_ORIGIN}/${file}`);
                } catch (_) {
                    return null;
                }
            })
            .filter(
                url =>
                    url &&
                    url.origin === SITE_ORIGIN &&
                    (articlePage
                        ? /^\/blog-module\/blog-entries\/[^/]+\/article\.html$/.test(url.pathname)
                        : url.pathname.startsWith('/' + prefix) && url.pathname !== '/' + prefix)
            )
            .map(url => url.href);
        expected = expected.map(url => new URL(url).href);
        let lists = [];
        for (const match of html.matchAll(
            /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
        )) {
            try {
                const root = JSON.parse(match[1]);
                lists.push(
                    ...(Array.isArray(root['@graph']) ? root['@graph'] : [root]).filter(
                        node => node['@type'] === 'ItemList'
                    )
                );
            } catch (_) {
                errors.push(`${file}: invalid JSON-LD`);
            }
        }
        const structured =
            lists.length === 1 && Array.isArray(lists[0].itemListElement)
                ? lists[0].itemListElement.map((item, i) => (item.position === i + 1 ? item.url || item.item : ''))
                : [];
        if (JSON.stringify(visible) !== JSON.stringify(expected))
            errors.push(`${file}: visible briefing order does not match selection`);
        if (articlePage && JSON.stringify(structured) !== JSON.stringify(expected))
            errors.push(`${file}: ItemList order does not match selection`);
    };
    const index = prefix + 'index.html';
    if (approvedFiles.has(index))
        checkPage(
            index,
            eligible.map(item => SITE_ORIGIN + briefings.editionPath(item.edition.id)),
            false
        );
    for (const item of eligible) {
        const file = briefings.editionPath(item.edition.id).slice(1) + 'index.html';
        const expected = item.posts.map(post => hubs.articleUrl(post));
        checkPage(file, expected, true);
        for (const post of item.posts) {
            const date = dates.get(post.id);
            const articleFile = path.join(distRoot, 'blog-module/blog-entries', post.id, 'article.html');
            if (
                !taxonomy.isDay(date) ||
                date > today ||
                !fs.existsSync(articleFile) ||
                !htmlAttributes.pageIsIndexable(fs.readFileSync(articleFile, 'utf8'), hubs.articleUrl(post), {
                    direct: true,
                })
            )
                errors.push(`${file}: member ${post.id} is not a direct published story`);
        }
    }
}

export function validateJourneys(errors, { distRoot = DIST_ROOT, selected, today = taxonomy.athensDay() } = {}) {
    if (!selected) {
        const inputs = journeys.loadJourneyInputs();
        selected = journeys.selectJourneys(inputs.manifest, inputs.articles, { today });
    }
    const members = new Map();
    for (const item of selected.filter(item => item.eligible)) {
        for (const [index, post] of item.steps.entries()) {
            const file = `blog-module/blog-entries/${post.id}/article.html`;
            if (members.has(file)) errors.push(`${file}: overlapping eligible journeys`);
            members.set(file, { item, index });
        }
    }
    const dates = new Map();
    try {
        const data = JSON.parse(fs.readFileSync(path.join(distRoot, 'blog-module/blog-index-data.json'), 'utf8'));
        (data.p || []).forEach(row => dates.set(row[0], row[3]));
    } catch (error) {
        errors.push(`journeys: cannot read blog-index-data.json (${error.message})`);
    }
    const { BEGIN: begin, END: end } = journeyRender;
    const seen = new Set();
    // Actual and expected text get the same whitespace folding (a double space in an approved title is valid).
    const fold = value => value.replace(/\s+/g, ' ').trim();
    const textContent = value => fold(htmlAttributes.decodeEntities(value.replace(/<[^>]*>/g, '')));
    const visit = (abs, file) => {
        if (!/\.html$/i.test(file)) return;
        const html = fs.readFileSync(abs, 'utf8');
        const member = members.get(file);
        if (member) seen.add(file);
        // Real marker comments only (the renderer's locator); marker strings in scripts or text are body content.
        let regions;
        try {
            regions = journeyRender.journeyRegions(html);
        } catch (error) {
            errors.push(`${file}: ${error.message}`);
            return;
        }
        if (!member) {
            if (regions.length) errors.push(`${file}: journey region on non-member`);
            return;
        }
        if (regions.length !== 1) {
            errors.push(`${file}: expected exactly one journey region`);
            return;
        }
        const [start, finish] = regions[0];
        const region = html.slice(start + begin.length, finish - end.length);
        const before = htmlAttributes.tags(html.slice(0, start));
        let articleDepth = 0;
        for (const tag of before) if (tag.name === 'article') articleDepth += tag.close ? -1 : 1;
        const next = /^\s*(<section\b[^>]*>)/i.exec(html.slice(finish));
        const nextTag = next && htmlAttributes.tags(next[1])[0];
        if (articleDepth !== 1 || !nextTag?.attrs.class?.split(/\s+/).includes('rr-pitwall'))
            errors.push(`${file}: journey is not immediately before the pit wall inside article`);
        if (htmlAttributes.tags(html).some(tag => !tag.close && tag.name === 'base'))
            errors.push(`${file}: journey page contains base element`);
        const tags = htmlAttributes.tags(region);
        const lists = [],
            links = [];
        let depth = 0,
            current = null;
        for (const tag of tags) {
            if (tag.name === 'ol') depth += tag.close ? -1 : 1;
            if (tag.name === 'li' && !tag.close && depth === 1) {
                current = { tag, links: [] };
                lists.push(current);
            }
            if (tag.name === 'li' && tag.close && depth === 1) current = null;
            if (tag.name === 'a' && !tag.close) {
                links.push(tag);
                if (current && depth === 1) current.links.push(tag);
            }
        }
        const { item, index } = member;
        const posts = item.steps;
        const listMarkup = [...region.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)];
        const validList =
            depth === 0 &&
            tags.filter(tag => !tag.close && tag.name === 'ol').length === 1 &&
            tags.filter(tag => !tag.close && tag.name === 'li').length === posts.length &&
            tags.filter(tag => !tag.close && tag.attrs['aria-current'] === 'step').length === 1 &&
            lists.length === posts.length &&
            listMarkup.length === posts.length &&
            links.length === posts.length - 1 &&
            lists.every((entry, i) => {
                if (i === index)
                    return (
                        entry.tag.attrs['aria-current'] === 'step' &&
                        entry.links.length === 0 &&
                        textContent(listMarkup[i][1]) === fold(`${posts[i].title} (αυτό το άρθρο)`)
                    );
                if (
                    Object.hasOwn(entry.tag.attrs, 'aria-current') ||
                    entry.links.length !== 1 ||
                    entry.links[0].unresolved.includes('href')
                )
                    return false;
                try {
                    return (
                        new URL(entry.links[0].attrs.href, `${SITE_ORIGIN}/${file}`).href === hubs.articleUrl(posts[i])
                    );
                } catch (_) {
                    return false;
                }
            });
        if (!validList) errors.push(`${file}: journey list does not match selected order and current step`);
        const paragraphs = [...region.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].map(match => textContent(match[1]));
        const label = `Ανάγνωση με σειρά · Μέρος ${index + 1} από ${posts.length}`;
        const ending = fold(
            index === posts.length - 1 ? 'Τέλος της σειράς.' : `Επόμενο: ${item.journey.steps[index].transition}`
        );
        if (!paragraphs.includes(label) || !paragraphs.includes(ending))
            errors.push(`${file}: journey label or transition does not match selection`);
        // Byte-exact against the renderer: heading, description, link titles and the nav/sector-stop attributes included.
        // The structural checks above stay as an independent reading of the same markup.
        const expected = `\n${journeyRender.journeyHtml(item, posts[index].id)}\n`;
        if (!region.startsWith(expected) || !/^[\t ]*$/.test(region.slice(expected.length)))
            errors.push(`${file}: journey component differs from the approved selection`);
    };
    function walkPublic(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) walkPublic(abs);
            else if (entry.isFile()) visit(abs, toPosix(path.relative(distRoot, abs)));
        }
    }
    walkPublic(distRoot);
    for (const [file, { item }] of members) {
        if (!seen.has(file)) errors.push(`${file}: missing journey member page`);
        const post = item.steps.find(post => file === `blog-module/blog-entries/${post.id}/article.html`);
        const date = dates.get(post.id),
            abs = path.join(distRoot, file);
        if (
            !taxonomy.isDay(date) ||
            date > today ||
            !fs.existsSync(abs) ||
            !htmlAttributes.pageIsIndexable(fs.readFileSync(abs, 'utf8'), hubs.articleUrl(post), { direct: true })
        )
            errors.push(`${file}: member is not a direct published story`);
    }
}
