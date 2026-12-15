const { Worker } = require('worker_threads');
const { execFileSync } = require('child_process');
const os = require('os');
const {
    fs,
    path,
    CONFIG,
    withArticleFiles,
    utils,
    getCardThumbnailPath,
    getImageDimensionsForPublicPath,
} = require('./shared');
const { primeImageDimensions, cardSrcset } = require('./image-sizes');
const { generateSitemap } = require('./sitemap');
const { generateFeed } = require('./feed');
const { injectRelatedArticles, approvedSubjects } = require('./related');
const { articleBuildCache } = require('./article-build-cache');
const { injectPrevNextLinks } = require('./nav');
const { renderArticleHtml, refreshArticleTaxonomy, withTopicLinks } = require('./article-render');
const { readingTimeFromPage, articleBodyHtml } = require('./reading-time');
const { injectAuthorsDirectory, injectHomeTeam } = require('./authors-page');
const { writeAuthorPages } = require('./author-pages');
const { LEGACY_ARTICLE_ARCHIVE, articleInputKind } = require('./article-inputs');
const { checkBodyLinks } = require('./body-links');
const { clampDescription, normalizeText, syncDescriptions, checkExcerpts } = require('./description');
const { injectHomePanels } = require('./home-panels');
const { injectHomepageHero, buildHomeLatest } = require('./home-hero');
const {
    storyImage,
    renderStoryImage,
    selectPaddock,
    renderCoverFrames,
    renderCoverFramePreloads,
    renderHomeJournal,
    renderHomeTech,
    selectHomeStories,
    injectHomeJournal,
} = require('./home-journal');
const { PUBLIC_CATEGORIES, getPostTaxonomy, athensDay } = require('../../site/blog-module/taxonomy');
const { buildPages, writeDiscoveryPages } = require('./discovery');
const { loadFoundation } = require('./entities');
const { writeSearchDestinations } = require('./search-destinations');
const { buildHubPages, writeHubPages, hubPath } = require('./entities/hubs');

const { loadPublishTimes, comparePosts } = require('./publish-order');
const { BLOG_INDEX_REL, renderedPath } = require('../build/asset-sources.mjs');
const { expandLegacyArticle, expandShells } = require('../build/include.mjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const EDITORIAL_SELECTION_PATH = path.join(__dirname, '..', '..', 'config', 'editorial', 'editorial-selection.json');

function parseBuildOptions(argv = process.argv, env = process.env) {
    const forceRebuild = argv.includes('--force') || argv.includes('-f');
    const maxWorkers = Math.min(parseInt(env.BLOG_WORKERS || '0', 10) || os.cpus().length, os.cpus().length);
    return { forceRebuild, maxWorkers };
}

function readJsonIfExists(filePath) {
    if (!fs.existsSync(filePath)) return null;
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (_) {
        return null;
    }
}

function generateMissingImageVariants() {
    const generatorPath = path.join(__dirname, 'generate-image-variants.js');
    if (!fs.existsSync(generatorPath)) return;
    execFileSync(process.execPath, [generatorPath, '--run', '--cards-only'], { stdio: 'inherit' });
}

function sameJsonExceptKey(left, right, key) {
    if (!left || !right) return false;
    const a = { ...left };
    const b = { ...right };
    delete a[key];
    delete b[key];
    return JSON.stringify(a) === JSON.stringify(b);
}

function runWorker(entryPath) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(path.join(__dirname, 'worker.js'), {
            workerData: { entryPath, outputPath: path.join(CONFIG.RENDERED_ENTRIES_DIR, path.basename(entryPath)) },
        });
        worker.on('message', resolve);
        worker.on('error', reject);
        worker.on('exit', code => {
            if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
        });
    });
}

async function runWorkerPool(entryPaths, concurrency) {
    const results = [];
    const failures = [];
    let index = 0;

    async function next() {
        if (index >= entryPaths.length) return;
        const currentIndex = index++;
        const entryPath = entryPaths[currentIndex];
        const folderName = path.basename(entryPath);

        try {
            const result = await runWorker(entryPath);
            if (result.ok && result.postData) {
                results.push(result.postData);
                console.log(`✅ [worker] ${folderName}`);
            } else {
                failures.push({ entryPath, error: result.error || 'no data' });
                console.warn(`❌ [worker] ${folderName}: ${result.error || 'no data'}`);
            }
        } catch (error) {
            failures.push({ entryPath, error: error.message });
            console.error(`❌ [worker] ${folderName}: ${error.message}`);
        }

        await next();
    }

    await Promise.all(Array.from({ length: concurrency }, () => next()));
    return { results, failures };
}

function fixMissingAuthors(blogPosts) {
    blogPosts.forEach(post => {
        if (!post.author || post.author === 'F1 Stories Team') {
            const lastChar = post.id.charAt(post.id.length - 1);
            if (Object.prototype.hasOwnProperty.call(CONFIG.AUTHOR_MAP, lastChar)) {
                post.author = CONFIG.AUTHOR_MAP[lastChar];
            }
        }
    });
}

async function buildIndexPosts(blogPosts) {
    return Promise.all(
        blogPosts.map(async post => {
            const { category, categories: ordered, tags } = getPostTaxonomy(post);
            // The primary category leads the list; it is the one that carries the colour signal.
            const categories = [category, ...ordered.filter(value => value !== category)];
            const thumbnail = getCardThumbnailPath(post.image);
            const thumbnailDimensions = await getImageDimensionsForPublicPath(thumbnail);
            return {
                id: post.id,
                title: post.title,
                author: post.author,
                date: post.date,
                thumbnail,
                thumbnailWidth: thumbnailDimensions && thumbnailDimensions.width ? thumbnailDimensions.width : 400,
                thumbnailHeight: thumbnailDimensions && thumbnailDimensions.height ? thumbnailDimensions.height : 188,
                excerpt: compactExcerpt(post.excerpt),
                readingTime: post.readingTime,
                categories,
                tags,
                hasSource: fs.existsSync(path.join(CONFIG.BLOG_DIR, post.id, 'source.txt')),
            };
        })
    );
}

// The search index keeps a shorter snippet of the article description, cut by the same rules.
function compactExcerpt(value, maxLength = 120) {
    return clampDescription(normalizeText(value), maxLength);
}

function jsonKb(value) {
    return Math.round(Buffer.byteLength(JSON.stringify(value)) / 1024);
}

// Run-length encodes a per-post boolean: comma-separated runs of a 0/1 marker
// followed by the run length in base36.
function runLengthFlags(posts, predicate) {
    const runs = [];
    let previous = null;
    let length = 0;
    posts.forEach(post => {
        const value = predicate(post);
        if (previous !== null && value === previous) {
            length += 1;
            return;
        }
        if (previous !== null) runs.push((previous ? '1' : '0') + length.toString(36));
        previous = value;
        length = 1;
    });
    if (previous !== null) runs.push((previous ? '1' : '0') + length.toString(36));
    return runs.join(',');
}

function buildCompactIndexData(posts) {
    const authors = Array.from(new Set(posts.map(post => post.author || 'F1 Stories')));
    const categories = PUBLIC_CATEGORIES;
    const tags = Array.from(new Set(posts.flatMap(post => post.tags || [])));
    const thumbnailFlags = runLengthFlags(
        posts,
        post => !!(post.thumbnail && /-card\.webp(?:\?.*)?$/i.test(post.thumbnail))
    );
    const sourceFlags = runLengthFlags(posts, post => !!post.hasSource);

    return {
        v: 2,
        a: authors,
        c: categories,
        t: tags,
        // Run-length encoded thumbnail variants. Each comma-separated run is
        // a 0/1 marker followed by its length in base36; 1 means the smaller
        // -card.webp file exists. Keeping this as a top-level field preserves
        // the 10-field post row and the compact feed budget.
        h: thumbnailFlags,
        // Same encoding; 1 means the folder has a source.txt the author tools
        // can edit. Source-less (legacy) articles are read-only there.
        s: sourceFlags,
        p: posts.map(post => [
            post.id,
            post.title,
            authors.indexOf(post.author || 'F1 Stories'),
            post.date,
            post.thumbnailWidth === 400 ? 0 : post.thumbnailWidth,
            post.thumbnailHeight,
            post.excerpt,
            post.readingTime,
            (post.categories || []).map(category => categories.indexOf(category)),
            (post.tags || []).map(tag => tags.indexOf(tag)),
        ]),
    };
}

function buildHubLinks({ hubs, pages }) {
    const generated = new Set(pages.map(page => page.path));
    return hubs
        .filter(hub => hub.eligible && generated.has(hubPath(hub.entity)))
        .map(hub => ({
            href: hubPath(hub.entity),
            label: hub.entity.labelEl,
            count: hub.posts.length,
            articleIds: hub.posts.map(post => post.id),
        }));
}

// Each approved topic hub on the cover of its approved stories (ordered by route); every other page loses any earlier
// topic link, so the set always matches the published hubs.
function injectTopicLinks(blogPosts, hubLinks, entriesDir = CONFIG.RENDERED_ENTRIES_DIR) {
    const byArticle = new Map();
    hubLinks
        .slice()
        .sort((a, b) => (a.href < b.href ? -1 : a.href > b.href ? 1 : 0))
        .forEach(link =>
            (link.articleIds || []).forEach(id => {
                if (!byArticle.has(id)) byArticle.set(id, []);
                if (!byArticle.get(id).some(other => other.href === link.href)) byArticle.get(id).push(link);
            })
        );
    for (const post of blogPosts) {
        const file = path.join(entriesDir, post.id, 'article.html');
        if (!fs.existsSync(file)) continue;
        const html = fs.readFileSync(file, 'utf8');
        const updated = withTopicLinks(html, byArticle.get(post.id));
        if (updated !== html) fs.writeFileSync(file, updated);
    }
}

// The Edition Index: the blog index and its additive section, month and archive pages (see discovery.js). The
// pages are static files; blog-index.js only renders the ?category= / ?author= / ?q= views on top of them.
function injectEdition(
    indexPosts,
    selection = {},
    { today = athensDay(), hubLinks = [], collectionLinks = [], briefingLinks = [] } = {}
) {
    const blogDir = CONFIG.OUTPUT_HTML_DIR;
    if (!fs.existsSync(path.join(blogDir, 'index.html'))) {
        console.warn(`⚠️  Blog index HTML not found, Edition Index skipped: ${blogDir}`);
        return null;
    }
    const edition = buildPages(indexPosts, {
        today,
        selection,
        hubLinks,
        collectionLinks,
        briefingLinks,
        deps: { storyImage, renderStoryImage, cardSrcset },
    });
    edition.model.warnings.forEach(warning =>
        console.warn(`⚠️  editorial-selection.json: ${warning}; the week leads with its newest story`)
    );
    writeDiscoveryPages(blogDir, edition);
    console.log(`Edition Index rendered: ${edition.pages.length} pages into ${blogDir}`);
    return edition;
}

function loadEditorialSelection(filePath = EDITORIAL_SELECTION_PATH) {
    if (!fs.existsSync(filePath)) return {};
    try {
        const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (error) {
        console.warn(
            `⚠️  ${path.basename(filePath)} is not valid JSON; the Journal front falls back to the newest stories (${error.message})`
        );
        return {};
    }
}

async function renderArticlePages(posts, legacyIds) {
    for (const post of posts) {
        const entryPath = path.join(CONFIG.BLOG_DIR, post.id);
        if (!legacyIds.has(post.id)) {
            await withArticleFiles(() => renderArticleHtml(post, entryPath, post.id));
            continue;
        }
        const html = await expandLegacyArticle(
            fs.readFileSync(path.join(entryPath, 'article.html'), 'utf8'),
            REPO_ROOT,
            post.id
        );
        const content = articleBodyHtml(html);
        if (content.trim()) {
            await withArticleFiles(() => renderArticleHtml({ ...post, content }, entryPath, post.id));
        } else {
            const output = path.join(CONFIG.RENDERED_ENTRIES_DIR, post.id);
            utils.ensureDirectory(output);
            fs.writeFileSync(path.join(output, 'article.html'), refreshArticleTaxonomy(html, post));
        }
    }
}

function classifyEntries(entryFolders, legacy) {
    const buildable = [];
    const ignored = [];
    const legacyIds = new Set();
    for (const entryPath of entryFolders) {
        const entryFiles = fs
            .readdirSync(entryPath, { withFileTypes: true })
            .filter(entry => entry.isFile())
            .map(entry => entry.name);
        const id = path.basename(entryPath);
        const kind = articleInputKind(id, entryFiles, legacy);
        if (kind === 'legacy') legacyIds.add(id);
        else if (kind) buildable.push(entryPath);
        else ignored.push(id);
    }
    return { buildable, ignored, legacyIds };
}

async function processBlogEntries(options = {}) {
    const resolvedOptions = Object.assign(parseBuildOptions(), options);
    const { forceRebuild, maxWorkers } = resolvedOptions;

    const entryFolders = fs
        .readdirSync(CONFIG.BLOG_DIR, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => path.join(CONFIG.BLOG_DIR, entry.name));
    console.log(`Found ${entryFolders.length} potential blog entry folders`);

    await expandShells(REPO_ROOT);
    const indexPath = renderedPath(REPO_ROOT, BLOG_INDEX_REL);
    const legacy = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, LEGACY_ARTICLE_ARCHIVE), 'utf8'));
    const { buildable, ignored, legacyIds } = classifyEntries(entryFolders, legacy);
    if (ignored.length) console.log(`Ignoring ${ignored.length} folders without article inputs.`);

    // Rebuild this projection from current sources and raw worker outputs, including on a cache hit.
    fs.rmSync(CONFIG.RENDERED_ENTRIES_DIR, { recursive: true, force: true });
    const cache = articleBuildCache(REPO_ROOT);
    const digests = new Map();
    const toBuild = [];
    const cachedPosts = [];
    for (const entry of buildable) {
        const id = path.basename(entry);
        const digest = cache.digest(entry);
        digests.set(id, digest);
        const cached = forceRebuild ? null : cache.restore(id, digest);
        if (cached) cachedPosts.push(cached);
        else toBuild.push(entry);
    }
    const concurrency = Math.min(maxWorkers, toBuild.length || 1);
    console.log(`\n🔨 Building ${toBuild.length} entries with ${concurrency} workers...\n`);
    const { results: freshPosts, failures } = await runWorkerPool(toBuild, concurrency);
    if (failures.length) {
        const first = failures[0];
        throw new Error(
            `Blog build failed for ${failures.length} entries. First failure: ${path.basename(first.entryPath)}: ${first.error}`
        );
    }
    for (const post of freshPosts) cache.save(post, digests.get(post.id));
    cache.prune(new Set(digests.keys()));

    const blogPosts = [...freshPosts, ...cachedPosts];
    for (const id of legacyIds) {
        const { sameDayPosition, ...metadata } = legacy[id];
        const html = fs.readFileSync(path.join(CONFIG.BLOG_DIR, id, 'article.html'), 'utf8');
        blogPosts.push({ id, ...metadata, readingTime: readingTimeFromPage(html) || metadata.readingTime });
    }
    if (!blogPosts.length) throw new Error('No blog posts were successfully processed');
    fixMissingAuthors(blogPosts);
    syncDescriptions(blogPosts);
    checkExcerpts(blogPosts);
    blogPosts.forEach(post => {
        Object.assign(post, getPostTaxonomy(post));
        delete post.tag;
    });
    console.log(
        `\n✅ Total: ${blogPosts.length} posts (${freshPosts.length} built, ${cachedPosts.length} cached, ${legacyIds.size} archived)`
    );

    const publishTimes = loadPublishTimes(process.env.F1S_PUBLISH_HISTORY_ROOT || REPO_ROOT);
    const legacyOrderById = new Map(
        blogPosts
            .map(post => post.id)
            .filter(id => Number.isInteger(legacy[id]?.sameDayPosition))
            .map(id => [id, legacy[id].sameDayPosition])
    );
    blogPosts.sort((a, b) => comparePosts(a, b, { publishTimes, legacyOrderById }));

    const lastUpdated = new Date().toISOString();
    const blogData = {
        posts: blogPosts,
        lastUpdated,
    };
    const previousBlogData = readJsonIfExists(CONFIG.OUTPUT_JSON);
    if (sameJsonExceptKey(previousBlogData, blogData, 'lastUpdated') && previousBlogData.lastUpdated) {
        blogData.lastUpdated = previousBlogData.lastUpdated;
    }
    utils.ensureDirectory(path.dirname(CONFIG.OUTPUT_JSON));
    fs.writeFileSync(CONFIG.OUTPUT_JSON, JSON.stringify(blogData, null, 2));
    console.log(`Blog data saved to ${CONFIG.OUTPUT_JSON}`);

    const sourceCache = {
        posts: blogPosts.map(({ content, ...metadata }) => metadata),
        lastUpdated,
    };
    const previousCache = readJsonIfExists(CONFIG.SOURCE_CACHE_JSON);
    if (sameJsonExceptKey(previousCache, sourceCache, 'lastUpdated') && previousCache.lastUpdated) {
        sourceCache.lastUpdated = previousCache.lastUpdated;
    }
    utils.ensureDirectory(path.dirname(CONFIG.SOURCE_CACHE_JSON));
    fs.writeFileSync(CONFIG.SOURCE_CACHE_JSON, JSON.stringify(sourceCache, null, 2));

    // Workers may have just converted newly supplied hero images to WebP.
    // Generate missing card variants now, before archive/home payloads resolve
    // their thumbnail paths, while the generator's existence checks keep this
    // incremental for an unchanged archive.
    generateMissingImageVariants();
    await withArticleFiles(() => primeImageDimensions());
    const indexPosts = await buildIndexPosts(blogPosts);
    const compactIndexData = buildCompactIndexData(indexPosts);
    fs.writeFileSync(indexPath, JSON.stringify(compactIndexData, null, 0));
    console.log(`Blog index data saved to ${indexPath} (${jsonKb(compactIndexData)} KB)`);

    const today = athensDay();
    const { registry, manifest } = loadFoundation();
    const entities = buildHubPages(registry, manifest, blogPosts, {
        today,
        indexPosts,
        deps: { storyImage, renderStoryImage, cardSrcset },
    });
    const { buildCollectionPages, writeCollectionPages } = require('./collections/pages');
    const collections = buildCollectionPages(blogPosts, {
        today,
        indexPosts,
        deps: { storyImage, renderStoryImage, cardSrcset },
    });
    const selection = loadEditorialSelection();
    const hubLinks = buildHubLinks(entities);
    // Briefings: selected here for the Edition aside, re-selected after the final article pages below (must agree).
    const { buildBriefingPages, writeBriefingPages } = require('./briefings/pages');
    const briefingOptions = { today, indexPosts, deps: { storyImage, renderStoryImage, cardSrcset } };
    const briefingLinks = buildBriefingPages(blogPosts, briefingOptions).links;
    require('./briefings/model').recordPublicationDay(today);
    const edition = injectEdition(indexPosts, selection, {
        today,
        hubLinks,
        collectionLinks: collections.links,
        briefingLinks,
    });
    injectAuthorsDirectory(indexPosts);
    injectHomeTeam(indexPosts);

    const homeLatest = await buildHomeLatest(blogPosts);
    const homeLatestPath = path.join(path.dirname(CONFIG.OUTPUT_HTML_DIR), 'home-latest.json');
    fs.writeFileSync(homeLatestPath, JSON.stringify(homeLatest, null, 0));
    console.log(`Home latest data saved to ${homeLatestPath} (${jsonKb(homeLatest)} KB)`);
    injectHomepageHero(homeLatest[0]);
    injectHomeJournal(indexPosts, blogPosts, selection);
    await injectHomePanels(undefined, blogPosts);

    writeHubPages(CONFIG.OUTPUT_HTML_DIR, entities.pages);
    writeCollectionPages(CONFIG.OUTPUT_HTML_DIR, collections.pages);
    console.log(`Collections rendered: ${collections.pages.length} approved public pages`);
    writeSearchDestinations(entities);
    console.log(`Entity hubs rendered: ${entities.pages.length} approved public pages`);
    generateFeed(blogPosts);
    await renderArticlePages(blogPosts, legacyIds);
    await injectRelatedArticles(blogPosts, { today, subjects: approvedSubjects(entities.hubs) });
    injectTopicLinks(blogPosts, hubLinks);
    injectPrevNextLinks(blogPosts);
    // Reading journeys: selected against this build's final article pages, injected after every other article pass.
    const journeyModel = require('./journeys/model');
    const journeys = journeyModel.selectJourneys(journeyModel.loadJourneyInputs().manifest, blogPosts, { today });
    const { injectJourneys } = require('./journeys/pages');
    const journeyArticles = injectJourneys(CONFIG.RENDERED_ENTRIES_DIR, journeys);
    console.log(`Reading journeys rendered: ${journeyArticles.length} article pages`);
    const briefings = buildBriefingPages(blogPosts, briefingOptions);
    if (JSON.stringify(briefings.links) !== JSON.stringify(briefingLinks))
        throw new Error('briefings: eligibility changed after the article pages were rendered; rebuild');
    writeBriefingPages(CONFIG.OUTPUT_HTML_DIR, briefings.pages);

    // After the article pages: an author page lists a story only once its page is public.
    const authorPages = writeAuthorPages(blogPosts, { today });
    const { writeRaceDeskHubs } = await import('../build/race-desk-hubs.mjs');
    const raceDeskPages = await writeRaceDeskHubs(REPO_ROOT, undefined, { posts: blogPosts, today });
    generateSitemap(
        blogPosts,
        [
            ...(edition ? edition.pages.filter(page => page.file !== 'index.html') : []),
            ...entities.pages,
            ...collections.pages,
            ...briefings.pages,
            ...raceDeskPages,
        ],
        authorPages
    );
    checkBodyLinks(blogPosts, { today });

    // Standings caches are refreshed only by `npm run build:standings-data`.
    console.log('Blog processing complete');
}

if (require.main === module) {
    processBlogEntries().catch(error => {
        console.error('Blog processing failed:', error);
        process.exitCode = 1;
    });
}

module.exports = {
    storyImage,
    renderStoryImage,
    parseBuildOptions,
    runWorker,
    runWorkerPool,
    fixMissingAuthors,
    buildIndexPosts,
    buildCompactIndexData,
    loadEditorialSelection,
    buildHubLinks,
    injectTopicLinks,
    injectEdition,
    renderHomeJournal,
    selectPaddock,
    renderCoverFrames,
    renderCoverFramePreloads,
    renderHomeTech,
    selectHomeStories,
    injectHomeJournal,
    injectHomepageHero,
    buildHomeLatest,
    classifyEntries,
    processBlogEntries,
};
