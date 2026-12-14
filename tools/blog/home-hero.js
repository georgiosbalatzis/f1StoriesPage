const {
    fs,
    path,
    CONFIG,
    articleAssetPath,
    escapeHtmlAttribute,
    getCardThumbnailPath,
    getImageDimensionsForPublicPath,
} = require('./shared');
const { truthfulSrcset } = require('./image-sizes');
const { mediaFor, slotOf, cardDisclosureHtml } = require('./media-meta');
const { htmlToPlainText } = require('./metadata');
const { articleBodyHtml } = require('./reading-time');
const { categoryLabel, authorLabel, greekUpper, formatDate } = require('../../site/blog-module/taxonomy');
const { renderedPath, resolvePublicPath } = require('../build/asset-sources.mjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function replaceInlineMarkedBlock(html, begin, end, value) {
    const start = html.indexOf(begin);
    const finish = html.indexOf(end, start + begin.length);
    if (start === -1 || finish === -1 || finish < start) return html;
    return html.slice(0, start + begin.length) + value + html.slice(finish);
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function setHtmlAttribute(attributes, name, value) {
    const pattern = new RegExp(`\\s${escapeRegExp(name)}\\s*=\\s*"[^"]*"`, 'i');
    const replacement = ` ${name}="${escapeHtmlAttribute(value)}"`;
    return pattern.test(attributes) ? attributes.replace(pattern, replacement) : attributes + replacement;
}

function removeHtmlAttribute(attributes, name) {
    return attributes.replace(new RegExp(`\\s${escapeRegExp(name)}\\s*=\\s*"[^"]*"`, 'i'), '');
}

function updateElementById(html, id, update) {
    const idPattern = escapeRegExp(id);
    const elementPattern = new RegExp(`(<(?:img|source|link)\\b(?=[^>]*\\bid="${idPattern}"[^>]*>)[^>]*)(\\/?>)`, 'i');
    return html.replace(elementPattern, (match, attributes, closing) => update(attributes) + closing);
}

function getHomepageHeroVariant(image, extension) {
    const marker = '/blog-module/blog-entries/';
    if (!image || !image.startsWith(marker)) return '';
    const relative = image.slice(marker.length).split('?')[0];
    const parts = relative.split('/');
    if (parts.length < 2) return '';
    const entryId = parts.shift();
    const imageName = parts.pop();
    const variantName = `${path.parse(imageName).name}.${extension}`;
    const entryPath = path.join(CONFIG.BLOG_DIR, entryId);
    if (!fs.existsSync(articleAssetPath(entryPath, variantName))) return '';
    return `${marker}${entryId}/${variantName}`;
}

async function buildHomepageHeroData(post) {
    const image = (post && (post.backgroundImage || post.image)) || CONFIG.DEFAULT_BLOG_IMAGE;
    const dimensions = await getImageDimensionsForPublicPath(image);
    return {
        image,
        avif: getHomepageHeroVariant(image, 'avif'),
        width: dimensions && dimensions.width ? dimensions.width : 1920,
        height: dimensions && dimensions.height ? dimensions.height : 1080,
    };
}

function replaceHomepageTextSlot(html, id, begin, end, value) {
    const hasMarkers = html.indexOf(begin) !== -1 && html.indexOf(end) !== -1;
    const updated = replaceInlineMarkedBlock(html, begin, end, value);
    if (hasMarkers) return updated;
    const idPattern = escapeRegExp(id);
    const tagName = id === 'hero-title' ? 'h2' : id === 'hero-category' ? 'span' : 'p';
    const elementPattern = new RegExp(`(<${tagName}\\b[^>]*\\bid="${idPattern}"[^>]*>)[\\s\\S]*?(</${tagName}>)`, 'i');
    return html.replace(elementPattern, (match, open, close) => open + value + close);
}

function heroTitlePresentation(value) {
    const title = String(value || '').trim();
    if (title.endsWith('.') && !title.endsWith('..')) {
        return { text: title.slice(0, -1), period: '.', showPeriod: true };
    }
    if (/[!?;…]$/.test(title) || title.endsWith('.')) {
        return { text: title, period: '', showPeriod: false };
    }
    return { text: title, period: '.', showPeriod: true };
}

// The cover headline steps down in size as it grows, so long titles keep to about four lines.
function heroTitleSizeClass(text) {
    const length = String(text || '').length;
    return length <= 30 ? 'is-short' : length <= 60 ? 'is-medium' : 'is-long';
}

function updateHomepageHeroPeriod(html, presentation) {
    return html.replace(
        /(<span\b[^>]*\bclass="[^"]*\bhero-period\b[^"]*"[^>]*)(>)[^<]*(<\/span>)/i,
        (match, attributes, opening, closing) => {
            let updatedAttributes = setHtmlAttribute(attributes, 'aria-hidden', 'true');
            updatedAttributes = presentation.showPeriod
                ? removeHtmlAttribute(updatedAttributes, 'hidden')
                : setHtmlAttribute(updatedAttributes, 'hidden', 'hidden');
            return updatedAttributes + opening + presentation.period + closing;
        }
    );
}

const HOME_COVER_MIN_WIDTH = 1200;
const HOME_COVER_RENDER_WIDTH = 1100;

function injectHomepageHero(hero, indexHtmlPath = renderedPath(REPO_ROOT, 'index.html')) {
    if (!fs.existsSync(indexHtmlPath) || !hero) {
        console.warn(`⚠️  Homepage HTML not found, static lead render skipped: ${indexHtmlPath}`);
        return false;
    }

    const image = hero.heroImage || hero.image || CONFIG.DEFAULT_BLOG_IMAGE;
    const avif = hero.heroAvif || '';
    const webp = /\.webp(?:\?.*)?$/i.test(image) ? image : '';
    const titlePresentation = heroTitlePresentation(hero.title || 'F1 Stories');
    const title = escapeHtmlAttribute(titlePresentation.text);
    const category = escapeHtmlAttribute(greekUpper(categoryLabel(hero.category || 'News')));
    const deck = escapeHtmlAttribute(hero.deck || '');
    const lede = escapeHtmlAttribute(hero.lede || '');
    const byline = escapeHtmlAttribute(
        `${authorLabel(hero.author || 'F1 Stories')} · ${formatDate(hero.date || '', 'long')}`
    );
    const storyId = hero.slug || hero.id || '';
    const href = `/blog-module/blog-entries/${encodeURIComponent(storyId)}/article.html`;
    const width = parseInt(hero.heroImageWidth, 10) || 1920;
    const height = parseInt(hero.heroImageHeight, 10) || 1080;
    // The cover renders up to ~1,100 CSS px wide (1920 viewport). An unmeasured image (no width) is not flagged.
    const measuredWidth = parseInt(hero.heroImageWidth, 10);
    if (measuredWidth > 0 && measuredWidth < HOME_COVER_MIN_WIDTH) {
        console.warn(
            `⚠️  Cover image ${image} (story ${storyId}) is ${measuredWidth}px wide; the homepage cover renders up to ~${HOME_COVER_RENDER_WIDTH}px, so it is upscaled ${(HOME_COVER_RENDER_WIDTH / measuredWidth).toFixed(2)}× at 1920 (double on 2× displays). Supply a ≥1,600px master (D8).`
        );
    }
    // The lead frame is the full width up to 1099px and half the page above it (the cover strip).
    const imageSizes = '(max-width: 1099px) 100vw, 50vw';
    // A master wider than the 800px copy is offered at both widths, so a phone does not fetch the 1,600px file. The
    // cover is the story's 1.webp or its separate 2.webp cover; AVIF only as a complete set (mobile copy and master).
    const base = (/\/blog-module\/blog-entries\/[^/]+\/([12])\.webp$/.exec(image) || [])[1];
    const heroDir = path.join(CONFIG.BLOG_DIR, storyId);
    const heroSet = names =>
        width > 800 && base
            ? truthfulSrcset(heroDir, names, name => `/blog-module/blog-entries/${storyId}/${name}`)
                  .split(', ')
                  .filter(Boolean)
            : [];
    const widths = {
        webp: heroSet([`${base}-card.webp`, `${base}-mobile.webp`, `${base}.webp`]),
        avif:
            avif.endsWith(`/${base}.avif`) && fs.existsSync(articleAssetPath(heroDir, `${base}-mobile.avif`))
                ? heroSet([`${base}-mobile.avif`, `${base}.avif`])
                : [],
    };
    // Widest first: validate-public-artifact reads the first candidate as the story image.
    const avifSet = widths.avif.length > 1 ? [...widths.avif].reverse().join(', ') : '';
    const webpSet = widths.webp.length > 1 ? [...widths.webp].reverse().join(', ') : '';
    let html = fs.readFileSync(indexHtmlPath, 'utf8');
    const original = html;

    html = replaceHomepageTextSlot(
        html,
        'hero-category',
        '<!-- f1s:hero-category:begin -->',
        '<!-- f1s:hero-category:end -->',
        category
    );
    html = replaceHomepageTextSlot(
        html,
        'hero-title',
        '<!-- f1s:hero-title:begin -->',
        '<!-- f1s:hero-title:end -->',
        title
    );
    html = updateHomepageHeroPeriod(html, titlePresentation);
    html = html.replace(
        /(<h2\b[^>]*\bid="hero-title"[^>]*)(>)/i,
        (match, attributes, closing) =>
            setHtmlAttribute(attributes, 'class', heroTitleSizeClass(titlePresentation.text)) + closing
    );
    html = replaceHomepageTextSlot(
        html,
        'hero-story-deck',
        '<!-- f1s:hero-deck:begin -->',
        '<!-- f1s:hero-deck:end -->',
        deck
    );
    html = replaceHomepageTextSlot(
        html,
        'hero-story-excerpt',
        '<!-- f1s:hero-excerpt:begin -->',
        '<!-- f1s:hero-excerpt:end -->',
        lede
    );
    html = replaceHomepageTextSlot(
        html,
        'hero-story-byline',
        '<!-- f1s:hero-byline:begin -->',
        '<!-- f1s:hero-byline:end -->',
        byline
    );

    // The button and the cover photograph's frame both open the story.
    html = html.replace(
        /(<a\b[^>]*\bid="hero-(?:story|frame)-link"[^>]*\bhref=")[^"]*(")/gi,
        `$1${escapeHtmlAttribute(href)}$2`
    );
    html = updateElementById(html, 'hero-source-avif', attributes => {
        const updated = avif
            ? setHtmlAttribute(attributes, 'srcset', avifSet || avif)
            : removeHtmlAttribute(attributes, 'srcset');
        return avifSet ? setHtmlAttribute(updated, 'sizes', imageSizes) : removeHtmlAttribute(updated, 'sizes');
    });
    html = updateElementById(html, 'hero-source-webp', attributes => {
        const updated = webp
            ? setHtmlAttribute(attributes, 'srcset', webpSet || webp)
            : removeHtmlAttribute(attributes, 'srcset');
        return webpSet ? setHtmlAttribute(updated, 'sizes', imageSizes) : removeHtmlAttribute(updated, 'sizes');
    });
    // The editors' record for the cover picture: its focal point drives the lead's crop (home.css reads
    // --f1s-hero-position), and artwork with printed type is shown whole (data-media).
    const heroMeta = mediaFor(storyId, slotOf(image));
    html = updateElementById(html, 'hero-image', attributes => {
        let updated = setHtmlAttribute(attributes, 'src', image);
        updated = removeHtmlAttribute(updated, 'srcset');
        updated = setHtmlAttribute(updated, 'alt', hero.title || 'F1 Stories');
        updated = setHtmlAttribute(updated, 'width', width);
        updated = setHtmlAttribute(updated, 'height', height);
        updated = setHtmlAttribute(updated, 'sizes', imageSizes);
        updated =
            heroMeta && heroMeta.type && heroMeta.type !== 'photo'
                ? setHtmlAttribute(updated, 'data-media', heroMeta.type)
                : removeHtmlAttribute(updated, 'data-media');
        updated =
            heroMeta && heroMeta.focus
                ? setHtmlAttribute(updated, 'style', `--f1s-hero-position: ${heroMeta.focus}`)
                : removeHtmlAttribute(updated, 'style');
        return updated;
    });
    const heroLabel = cardDisclosureHtml(storyId, image).replace('<span class=', '<span id="hero-ai-label" class=');
    html = html
        .replace(/<span id="hero-ai-label"[^>]*>[^<]*<\/span>/, '')
        .replace(/(<picture id="hero-picture">[\s\S]*?<\/picture>)/, `$1${heroLabel}`);
    html = updateElementById(html, 'hero-image-preload', attributes => {
        // Typed when it is the AVIF, so a browser without AVIF skips it instead of fetching a file it will not show;
        // its candidates are those of the source the browser will use, so the preload is the displayed file.
        let updated = setHtmlAttribute(attributes, 'href', avif || image);
        updated = avif ? setHtmlAttribute(updated, 'type', 'image/avif') : removeHtmlAttribute(updated, 'type');
        const preloadSet = avif ? avifSet : webpSet;
        updated = preloadSet
            ? setHtmlAttribute(updated, 'imagesrcset', preloadSet)
            : removeHtmlAttribute(updated, 'imagesrcset');
        updated = setHtmlAttribute(updated, 'imagesizes', imageSizes);
        return updated;
    });
    // Social cards are assembled separately; the source homepage keeps its stable brand fallback.

    if (html !== original) {
        fs.writeFileSync(indexHtmlPath, html);
        console.log(`Homepage lead story rendered into ${indexHtmlPath}`);
        return true;
    }
    return false;
}

// Cover copy comes from the article's opening paragraph and is cut only at sentence ends:
// `deck` gathers whole sentences up to 160 characters (or one opening sentence up to 240),
// `lede` is the next whole sentence.
function heroCopy(post) {
    let html = typeof post.content === 'string' ? post.content : '';
    if (!html) {
        try {
            html = articleBodyHtml(
                fs.readFileSync(
                    resolvePublicPath(REPO_ROOT, `blog-module/blog-entries/${post.id}/article.html`),
                    'utf8'
                )
            ).replace(/<header class="rr-data__head">[\s\S]*?<\/header>/g, '');
        } catch (_) {
            html = '';
        }
    }
    const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(html);
    const sentences = htmlToPlainText(paragraph ? paragraph[1] : '').match(/[^.!;;?…]+[.!;;?…]+(?=\s|$)/g) || [];
    const clean = sentences
        .map(sentence => sentence.trim())
        .filter(sentence => sentence && !/(\.\.\.|…)$/.test(sentence));
    let deck = '';
    let next = 0;
    while (next < clean.length && (deck ? deck.length + 1 : 0) + clean[next].length <= 160) {
        deck = deck ? `${deck} ${clean[next]}` : clean[next];
        next += 1;
    }
    if (!deck && clean[0] && clean[0].length <= 240) {
        deck = clean[0];
        next = 1;
    }
    const lede = clean[next] && clean[next].length <= 320 ? clean[next] : '';
    return { deck, lede };
}

async function buildHomeLatest(blogPosts) {
    // [0] is the homepage cover; [1..3] fill the journal so the cover story is not repeated.
    return Promise.all(
        blogPosts.slice(0, 4).map(async post => {
            const thumbnail = getCardThumbnailPath(post.image);
            const thumbnailDimensions = await getImageDimensionsForPublicPath(thumbnail);
            const hero = await buildHomepageHeroData(post);
            const copy = heroCopy(post);
            return {
                title: post.title,
                slug: post.id,
                date: post.date,
                author: post.author || 'F1 Stories',
                category: (post.categories && post.categories[0]) || 'News',
                categories: post.categories || ['News'],
                excerpt: post.excerpt,
                ...(copy.deck ? { deck: copy.deck } : {}),
                ...(copy.lede ? { lede: copy.lede } : {}),
                thumbnail,
                thumbnailWidth: thumbnailDimensions && thumbnailDimensions.width ? thumbnailDimensions.width : 400,
                thumbnailHeight: thumbnailDimensions && thumbnailDimensions.height ? thumbnailDimensions.height : 188,
                heroImage: hero.image,
                ...(hero.avif ? { heroAvif: hero.avif } : {}),
                heroImageWidth: hero.width,
                heroImageHeight: hero.height,
            };
        })
    );
}

module.exports = { injectHomepageHero, buildHomeLatest };
