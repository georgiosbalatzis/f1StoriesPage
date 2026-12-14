const { fs, path, CONFIG, articleAssetPath, publicPathToFsPath, escapeHtmlAttribute } = require('./shared');
const { truthfulSrcset, cardSrcset } = require('./image-sizes');
const { mediaFor, slotOf, isContained, creditLineHtml, cardDisclosureHtml, mediaAttributes } = require('./media-meta');
const { extractMetadata } = require('./metadata');
const { readingTimeFromWords } = require('./reading-time');
const {
    selectCastArticles,
    isCastArticle,
    findTeamKey,
    latestDebriefRound,
    renderTelemetry,
    homeByline,
} = require('./home-panels');
const {
    authorThumb,
    findAuthor,
    categoryLabel,
    categoryKind,
    authorLabel,
    greekUpper,
    formatDate,
    ledgerDate,
    formatReadingTime,
} = require('../../site/blog-module/taxonomy');
const { renderedPath } = require('../build/asset-sources.mjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function storyUrl(post) {
    return post.url || `/blog-module/blog-entries/${post.id}/article.html`;
}

function primaryCategory(post) {
    return (post.categories && post.categories[0]) || 'News';
}

// The card-sized image, or '' when the article folder does not ship it.
function storyImage(post) {
    const image = post.thumbnail || post.image || '';
    if (!image || !image.startsWith('/blog-module/blog-entries/')) return image;
    return fs.existsSync(publicPathToFsPath(image)) ? image : '';
}

function storyReadingTime(post) {
    let readingTime = post.readingTime || post.readTime || '';
    if (!readingTime && post.wordCount) readingTime = readingTimeFromWords(post.wordCount);
    return formatReadingTime(readingTime);
}

// Linked thumbnails repeat their headline; standalone figures may supply a verified description.
// The editors' media record (media-metadata.json) adds the crop's focal point, marks artwork and archival prints for
// containment (data-media), and adds the AI label when the picture is documented as generated.
function renderStoryImage(post, image, { sizes, full = false, eager = false, disclose = true, alt = '' }) {
    const srcset = cardSrcset(image, full);
    const width = parseInt(post.thumbnailWidth, 10) || 400;
    const height = parseInt(post.thumbnailHeight, 10) || 188;
    return (
        `<img src="${escapeHtmlAttribute(image)}"` +
        (srcset ? ` srcset="${escapeHtmlAttribute(srcset)}" sizes="${sizes}"` : '') +
        ` width="${width}" height="${height}"` +
        (eager ? ' loading="eager" fetchpriority="high"' : ' loading="lazy"') +
        ` decoding="async" alt="${escapeHtmlAttribute(alt)}"${mediaAttributes(post.id, image)} data-fallback-src="${CONFIG.DEFAULT_BLOG_IMAGE}">` +
        (disclose ? cardDisclosureHtml(post.id, image) : '')
    );
}

// Homepage journal (THE PADDOCK): every story after the cover and the technical spread, newest first.
// The two newest with a picture stand beside the cover photograph, the next is the analysis feature, then
// the opinion columns (VOICES), the History pieces (ARCHIVE) and the news desk (WIRE). Each slot takes the
// newest eligible stories, so a quiet desk shows fewer items rather than another desk's.
const HOME_PADDOCK = Object.freeze({ frames: 2, voices: 3, archive: 2, wire: 4 });
const WIRE_CATEGORIES = new Set(['News', 'Teams', 'Drivers']);

function homeDate(value) {
    return formatDate(value);
}

// "3 λεπτά" → "3 ΛΕΠΤΑ" with a no-break space, so a wrap never splits number from unit.
function homeReadingTime(post) {
    const readingTime = storyReadingTime(post);
    return readingTime ? greekUpper(readingTime).replace(/(\d) /, '$1\u00a0') : '';
}

// Desk and reading time: "ΑΝΑΛΥΣΗ" then "9 ΛΕΠΤΑ".
function homeStoryMeta(post, { withDate = false } = {}) {
    const items = [
        `<span class="home-story__kind">${escapeHtmlAttribute(greekUpper(categoryLabel(primaryCategory(post))))}</span>`,
    ];
    if (withDate) items.push(`<time datetime="${escapeHtmlAttribute(post.date || '')}">${homeDate(post.date)}</time>`);
    const readingTime = homeReadingTime(post);
    if (readingTime) items.push(`<span>${escapeHtmlAttribute(readingTime)}</span>`);
    return `<p class="home-story__meta">${items.join('')}</p>`;
}

function selectPaddock(pool = []) {
    const used = new Set();
    const take = (count, accept) =>
        pool
            .filter(post => !used.has(post) && accept(post))
            .slice(0, count)
            .map(post => {
                used.add(post);
                return post;
            });
    const hasImage = post => Boolean(storyImage(post));
    const frames = take(HOME_PADDOCK.frames, hasImage);
    const feature = take(1, hasImage)[0] || take(1, () => true)[0] || null;
    const voices = take(HOME_PADDOCK.voices, post => primaryCategory(post) === 'Opinion');
    const archive = take(HOME_PADDOCK.archive, post => primaryCategory(post) === 'History');
    const wire = take(HOME_PADDOCK.wire, post => WIRE_CATEGORIES.has(primaryCategory(post)));
    return { frames, feature, voices, archive, wire };
}

// A cover frame's picture: the card, its 800px mobile copy and the original, with AVIF twins where they exist. The
// homepage is a reference source of tools/build/public-artifact.mjs, so every file named here is published (and
// validate-public-artifact.mjs fails the build if one is not). `source` is the blog post: its image is the original.
function coverFrameSources(post, source = {}) {
    const dir = path.join(CONFIG.BLOG_DIR, post.id);
    const has = name => fs.existsSync(articleAssetPath(dir, name));
    const url = name => `/blog-module/blog-entries/${post.id}/${name}`;
    const width = parseInt(source.imageWidth, 10) || 0;
    const height = parseInt(source.imageHeight, 10) || 0;
    // Every candidate at its measured width; the original only when the story's image is the 1.webp it measures.
    const original = /\/1\.webp$/.test(source.image || '');
    const card = has('1-card.webp');
    const split = value => (value ? value.split(', ') : []);
    const webp = card
        ? split(truthfulSrcset(dir, ['1-card.webp', '1-mobile.webp'].concat(original ? ['1.webp'] : []), url))
        : [];
    // AVIF only as a complete set (the mobile copy, plus the full file when the original is offered), so the two
    // formats never disagree on what is available.
    const avif =
        card && has('1-mobile.avif') && (!original || has('1.avif'))
            ? split(truthfulSrcset(dir, ['1-mobile.avif'].concat(original ? ['1.avif'] : []), url))
            : [];
    return { webp, avif, width, height };
}

// A frame's candidates and the `sizes` its box asks for, shared by the frame and its preload.
// The frames crop landscape photographs to tall boxes, so `sizes` asks for the box height times the picture's own
// proportions: the box is clamp(320px, 39vw, 600px) tall from 1100px and a 4:3 half-width box on tablets.
function coverFramePicture(post, source) {
    const { webp, avif, width, height } = coverFrameSources(post, source);
    const ratio =
        width && height
            ? width / height
            : (parseInt(post.thumbnailWidth, 10) || 16) / (parseInt(post.thumbnailHeight, 10) || 9);
    const r = ratio.toFixed(3);
    // Rounded down: a 150px-tall 16:9 frame needs 266.7px, and 267 at 3× would just miss the 800px copy. (Phones draw
    // 112×84 thumbnails; asking for that box picks the 400px card, measurably softer at 3×, so phones keep this rule.)
    const sizes =
        `(max-width: ${Math.round(300 * ratio)}px) ${Math.floor(150 * ratio)}px, (max-width: 767px) 50vw, ` +
        `(max-width: 1099px) ${ratio > 4 / 3 ? `calc(37.5vw * ${r})` : '50vw'}, (max-width: 1538px) calc(39vw * ${r}), ${Math.round(600 * ratio)}px`;
    return { webp, avif, width, height, sizes };
}

// From 768px the frames are the cover's largest pictures (the LCP on tablets and desktops), but the browser holds body
// images back until the render-blocking stylesheets have arrived. A head preload per frame, for the candidates its own
// picture uses there (the AVIF source when it has one, so a browser without AVIF skips it), starts them with the
// document; only a high-priority preload starts before the stylesheets finish (a default one measured no gain). Phones
// show the frames as thumbnails and do not preload them.
function renderCoverFramePreloads(frames = [], sourceOf = () => ({})) {
    const links = frames
        .map(post => {
            const { webp, avif, sizes } = coverFramePicture(post, sourceOf(post));
            const set = avif.length ? avif : webp;
            if (!set.length) return '';
            const href = set[set.length - 1].split(' ')[0];
            return (
                `\n    <link rel="preload" as="image" media="(min-width: 768px)"${avif.length ? ' type="image/avif"' : ''} href="${escapeHtmlAttribute(href)}" ` +
                `imagesrcset="${escapeHtmlAttribute(set.join(', '))}" imagesizes="${sizes}" fetchpriority="high">`
            );
        })
        .filter(Boolean);
    return links.length ? `${links.join('')}\n    ` : '';
}

// The two photographs beside the cover's: each frame is its story's link, captioned with desk and headline.
// They load at once with low priority; from 768px their head preloads (renderCoverFramePreloads) start them early.
function renderCoverFrames(frames = [], sourceOf = () => ({})) {
    return (
        frames
            .map(post => {
                const readingTime = homeReadingTime(post);
                const desk =
                    greekUpper(categoryLabel(primaryCategory(post))) + (readingTime ? ` · ${readingTime}` : '');
                const { webp, avif, width, height, sizes } = coverFramePicture(post, sourceOf(post));
                const fallback = storyImage(post);
                const img =
                    `<img src="${escapeHtmlAttribute(fallback)}" srcset="${escapeHtmlAttribute(webp.join(', '))}" sizes="${sizes}" ` +
                    `width="${width || parseInt(post.thumbnailWidth, 10) || 400}" height="${height || parseInt(post.thumbnailHeight, 10) || 225}" fetchpriority="low" decoding="async" alt=""${mediaAttributes(post.id, fallback)} data-fallback-src="${CONFIG.DEFAULT_BLOG_IMAGE}">`;
                // AVIF copies start at 800px; phones keep the 400px card, which already fills their 150px-tall frames.
                const picture = avif.length
                    ? `<picture><source type="image/avif" media="(min-width: 768px)" srcset="${escapeHtmlAttribute(avif.join(', '))}" sizes="${sizes}">${img}</picture>`
                    : img;
                return (
                    `\n        <a class="cover-frame" href="${escapeHtmlAttribute(storyUrl(post))}">${picture}${cardDisclosureHtml(post.id, fallback)}` +
                    `<span class="cover-frame__tag"><span>${escapeHtmlAttribute(desk)}</span>${escapeHtmlAttribute(post.title)}</span></a>`
                );
            })
            .join('') + (frames.length ? '\n        ' : '')
    );
}

function renderHomeJournal({ feature = null, voices = [], archive = [], wire = [] } = {}, featureDek = '') {
    const esc = escapeHtmlAttribute;
    const link = (post, text = post.title) => `<a href="${esc(storyUrl(post))}">${esc(text)}</a>`;
    const kind = post => categoryKind(primaryCategory(post));
    const byline = post =>
        `<p class="home-story__byline">${esc(homeByline(post.author))} · <time datetime="${esc(post.date || '')}">${homeDate(post.date)}</time></p>`;
    // Only the analysis feature is wide enough to need the full-size variant (as the old Journal lead did).
    const picture = (post, sizes, full = false) => {
        const image = storyImage(post);
        const alt = mediaFor(post.id, slotOf(image))?.alt || '';
        return image ? `<figure>${renderStoryImage(post, image, { sizes, full, alt })}</figure>` : '';
    };
    const blocks = [];
    if (feature) {
        const figure = picture(feature, '(max-width: 1099px) 100vw, 64vw', true);
        blocks.push(
            `<article class="pd-analysis${figure ? '' : ' pd-analysis--text'}" data-kind="${kind(feature)}">${figure}` +
                `<div class="pd-analysis__panel">${homeStoryMeta(feature)}<h3 class="pd-analysis__title">${link(feature)}</h3>` +
                (featureDek ? `<p class="pd-analysis__dek">${esc(featureDek)}</p>` : '') +
                `${byline(feature)}</div></article>`
        );
    }
    const wireList = wire.length
        ? '<section class="pd-wire" aria-labelledby="wire-heading"><h3 class="pd-label" id="wire-heading">WIRE · ΕΙΔΗΣΕΙΣ</h3><ol>' +
          wire
              .map(post => {
                  const date = ledgerDate(post.date);
                  const day = date
                      ? `<b>${date.day.padStart(2, '0')}</b>${date.month}<span class="visually-hidden"> ${date.year}</span>`
                      : '';
                  return (
                      `<li data-kind="${kind(post)}"><time class="pd-wire__date" datetime="${esc(post.date || '')}">${day}</time>` +
                      `<div>${homeStoryMeta(post)}<h4 class="pd-wire__title">${link(post)}</h4></div></li>`
                  );
              })
              .join('') +
          '</ol></section>'
        : '';
    // The first column carries its picture when it has one; the others are the writer and the headline.
    const voicesList = voices.length
        ? '<section class="pd-voices" aria-labelledby="voices-heading"><h3 class="pd-label" id="voices-heading">VOICES · ΑΠΟΨΗ</h3>' +
          voices
              .map((post, index) => {
                  const author = findAuthor(post.author);
                  const figure = index === 0 ? picture(post, '(max-width: 767px) 100vw, 26vw') : '';
                  const face = author
                      ? `<img src="${esc(authorThumb(author))}" alt="" width="96" height="96" loading="lazy" decoding="async">`
                      : '';
                  return (
                      `<article class="pd-voice${figure ? ' pd-voice--photo' : ''}" data-kind="${kind(post)}">${figure}` +
                      `<div><p class="pd-voice__who">${face}${esc(greekUpper(authorLabel(post.author || 'F1 Stories')))}</p>` +
                      `<h4 class="pd-voice__title">${link(post, `«${post.title}»`)}</h4>${homeStoryMeta(post, { withDate: true })}</div></article>`
                  );
              })
              .join('') +
          '</section>'
        : '';
    const archiveBand = archive.length
        ? '\n    <section class="pd-archive" aria-labelledby="archive-heading"><div class="container"><h3 class="pd-label" id="archive-heading">ARCHIVE · ΑΠΟ ΤΟ ΑΡΧΕΙΟ</h3><div class="pd-archive__grid">' +
          archive
              .map(
                  post =>
                      `<article class="pd-archive__item" data-kind="${kind(post)}">${picture(post, '(max-width: 767px) 100vw, 46vw')}` +
                      `${homeStoryMeta(post)}<h4 class="pd-archive__title">${link(post)}</h4>` +
                      (post.excerpt ? `<p class="pd-archive__excerpt">${esc(post.excerpt)}</p>` : '') +
                      '</article>'
              )
              .join('') +
          '</div></div></section>'
        : '';
    const split = wireList || voicesList ? `\n        <div class="pd-split">${wireList}${voicesList}</div>` : '';
    if (!blocks.length && !split && !archiveBand) return '';
    return `\n    <div class="container">${blocks.map(block => `\n        ${block}`).join('')}${split}\n    </div>${archiveBand}\n    `;
}

// The dark technical spread: one technical story under the "TECHNICAL." mast, beside its picture, with
// Friday's numbers for the team it names in a strip underneath (home-panels.js). Nothing is laid over the
// picture; `graphic` (the article's `homeImage: graphic`) also shows artwork with printed type uncropped.
function renderHomeTech(post, dek, telemetry, teamName, { graphic = false } = {}) {
    const image = storyImage(post);
    // The picture's caption is what the editors recorded for it (caption, credit, AI label), or nothing: the team
    // name printed as "ΕΙΚΟΝΑ / <TEAM>" read like a photo credit and was not one, so `teamName` is no longer printed.
    const imageMeta = image ? mediaFor(post.id, slotOf(image)) : null;
    const caption = creditLineHtml(imageMeta);
    graphic = graphic || isContained(imageMeta);
    const url = escapeHtmlAttribute(storyUrl(post));
    const date = String(post.date || '')
        .slice(0, 10)
        .split('-')
        .reverse()
        .join('.');
    const readingTime = homeReadingTime(post);
    const meta = [
        `<span class="home-story__kind">${escapeHtmlAttribute(greekUpper(categoryLabel(primaryCategory(post))))}</span>`,
    ]
        .concat(readingTime ? [`<span>${escapeHtmlAttribute(readingTime)}</span>`] : [])
        .join('');
    return (
        `
        <div class="container">
            <header class="pd-mast pd-mast--tech">
                <p class="pd-mast__word" aria-hidden="true">TECHNICAL<span>.</span></p>
                <p class="pd-mast__sub"><span>DEEP DIVE</span><span>ΤΕΧΝΙΚΗ ΑΝΑΛΥΣΗ</span></p>
            </header>
            <div class="tech-stage${graphic ? ' tech-stage--no-cross' : ''}" data-kind="${categoryKind(primaryCategory(post))}">
                <div class="tech-copy">
                    <p class="home-story__meta">${meta}</p>
                    <h2 class="tech-copy__title" id="tech-heading"><a href="${url}">${escapeHtmlAttribute(post.title)}</a></h2>` +
        (dek ? `\n                    <p class="tech-copy__dek">${escapeHtmlAttribute(dek)}</p>` : '') +
        `
                    <p class="home-story__byline">${escapeHtmlAttribute(homeByline(post.author))} · ${date}</p>
                    <a class="tech-copy__button" href="${url}">ΔΙΑΒΑΣΕ ΤΗΝ ΑΝΑΛΥΣΗ <span aria-hidden="true">→</span></a>
                </div>` +
        (image
            ? `
                <figure class="tech-photo">
                    <a class="tech-photo__media" href="${url}" tabindex="-1" aria-hidden="true">${renderStoryImage(post, image, { sizes: '(max-width: 1099px) 100vw, 58vw', full: true, disclose: false })}</a>${
                        caption
                            ? `
                    <figcaption>${caption}</figcaption>`
                            : ''
                    }
                </figure>`
            : '') +
        `
            </div>` +
        (telemetry ? `\n${telemetry}` : '') +
        `
        </div>
        `
    );
}

// The homepage's story slots, with no story in two of them: the cover (the newest story), the
// technical spread and the Journal (every other story, newest first; selectPaddock places them). The
// spread is the editor's `homeTech` pick in editorial-selection.json when it is valid, otherwise the newest
// Technical story that is not the cover, and the Journal then skips it. `posts` is newest first
// (comparePosts), which also settles same-day ties.
function selectHomeStories(posts, selection = {}) {
    const warnings = [];
    const cover = posts[0] || null;
    const isTechnical = post => primaryCategory(post) === 'Technical';
    let tech = null;
    const requested = selection && selection.homeTech;
    if (requested !== undefined && requested !== null && requested !== '') {
        const id = typeof requested === 'string' ? requested.trim() : '';
        const pick = id && posts.find(post => post.id === id);
        if (!id) warnings.push('homeTech must be one article id');
        else if (!pick) warnings.push(`homeTech "${id}" is not a published article`);
        else if (!isTechnical(pick)) warnings.push(`homeTech "${id}" is not a Technical story`);
        else if (pick === cover) warnings.push(`homeTech "${id}" is already the homepage cover`);
        else tech = pick;
    }
    if (!tech) tech = posts.find(post => post !== cover && isTechnical(post)) || null;
    const journal = posts.filter(post => post !== cover && post !== tech);
    return { cover, tech, journal, warnings };
}

function injectHomeJournal(
    indexPosts,
    blogPosts,
    selection = {},
    indexHtmlPath = renderedPath(REPO_ROOT, 'index.html')
) {
    if (!fs.existsSync(indexHtmlPath)) return false;
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    if (!html.includes('<!-- f1s:home-journal:begin -->')) {
        console.warn('⚠️  index.html has no home-journal markers; the homepage journal was not rendered');
        return false;
    }
    // The cover story itself is rendered by injectHomepageHero; its reading time and the two frames beside it come from here.
    const { cover, tech, journal, warnings } = selectHomeStories(indexPosts, selection);
    // Every article shown in ON AIR (and duplicate editions) stays out of the Journal and cover frames.
    const onAirArticles = selectCastArticles(blogPosts);
    const posts = journal.filter(post => !isCastArticle(post, onAirArticles));
    warnings.forEach(warning =>
        console.warn(
            `⚠️  editorial-selection.json: ${warning}; the technical spread falls back to the newest Technical story`
        )
    );
    const paddock = selectPaddock(posts);
    const featureSource = paddock.feature && blogPosts.find(post => post.id === paddock.feature.id);
    let updated = replaceInlineMarkers(
        html,
        'home-journal',
        renderHomeJournal(paddock, featureSource ? featureSource.excerpt || '' : '')
    );
    const frameSource = post => blogPosts.find(item => item.id === post.id) || {};
    updated = replaceInlineMarkers(updated, 'home-cover-frames', renderCoverFrames(paddock.frames, frameSource));
    updated = replaceInlineMarkers(
        updated,
        'home-frame-preload',
        renderCoverFramePreloads(paddock.frames, frameSource)
    );
    updated = replaceInlineMarkers(
        updated,
        'home-cover-time',
        cover ? escapeHtmlAttribute(homeReadingTime(cover)) : ''
    );
    if (tech && updated.includes('<!-- f1s:home-tech:begin -->')) {
        const source = blogPosts.find(post => post.id === tech.id) || tech;
        const teamKey = findTeamKey(tech.title, (tech.tags || []).join(' '));
        // Read explicit source provenance even when the article's cached metadata predates this contract.
        const sourcePath = path.join(CONFIG.BLOG_DIR, tech.id, 'source.txt');
        const metadata = fs.existsSync(sourcePath)
            ? extractMetadata(sourcePath, fs.readFileSync(sourcePath, 'utf8'))
            : {};
        const storyDate = String(tech.date || '').slice(0, 10);
        const season = metadata.debriefSeason;
        const round = latestDebriefRound(undefined, {
            season,
            date: storyDate,
            round: metadata.debriefRound,
            location: metadata.debriefLocation,
        });
        const team = round && round.teamIdealLap.find(item => item.teamKey === teamKey);
        const telemetry = renderTelemetry(round, teamKey, { season });
        updated = replaceInlineMarkers(
            updated,
            'home-tech',
            renderHomeTech(tech, source.excerpt || '', telemetry, team ? team.teamName : '', {
                graphic: source.homeImage === 'graphic',
            })
        );
    } else if (!tech && updated.includes('<!-- f1s:home-tech:begin -->')) {
        updated = replaceInlineMarkers(updated, 'home-tech', '\n');
    }
    if (updated.includes('<!-- f1s:home-tech:begin -->')) {
        // An empty eligible pool must not leave a previous feature visible; a later build restores the section.
        updated = updated.replace(/(<section id="tech")(?: hidden)?(?=\s)/, `$1${tech ? '' : ' hidden'}`);
    }
    if (updated === html) return false;
    fs.writeFileSync(indexHtmlPath, updated);
    console.log(`Homepage journal rendered into ${indexHtmlPath}`);
    return true;
}

function replaceInlineMarkers(html, name, value) {
    const pattern = new RegExp(`(<!-- f1s:${name}:begin -->)[\\s\\S]*?(<!-- f1s:${name}:end -->)`, 'g');
    return html.replace(pattern, (match, begin, end) => begin + value + end);
}

module.exports = {
    storyImage,
    renderStoryImage,
    selectPaddock,
    renderCoverFrames,
    renderCoverFramePreloads,
    renderHomeJournal,
    renderHomeTech,
    selectHomeStories,
    injectHomeJournal,
};
