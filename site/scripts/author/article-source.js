export function normalizeZipPath(path) {
    return String(path || '')
        .replace(/\\/g, '/')
        .replace(/^\.\/+/, '')
        .replace(/^\/+/, '');
}

// Housekeeping also accepts old exports whose source file was named after the article.
export function readArchive(zip, fileName, options) {
    const entries = Object.create(null);
    Object.keys(zip.files).forEach(name => {
        const entry = zip.files[name];
        if (!entry.dir) entries[normalizeZipPath(name)] = entry;
    });
    const paths = Object.keys(entries);
    if (!paths.length) throw new Error('Το ZIP είναι κενό.');

    let source = paths.find(path => /(?:^|\/)source\.txt$/i.test(path));
    if (!source && options && options.allowLegacyText) {
        source = paths.find(path => {
            const name = path.split('/').pop();
            return /\.txt$/i.test(name) && !/^readme\.txt$/i.test(name) && !/^article\./i.test(name);
        });
    }
    if (!source) throw new Error('Το ZIP δεν περιέχει source.txt.');

    const folder = source.includes('/') ? source.split('/')[0] : String(fileName || '').replace(/\.zip$/i, '');
    const images = [];
    paths.forEach(path => {
        const name = path.startsWith(folder + '/') ? path.slice(folder.length + 1) : path;
        const match = name.match(/^(\d+)\.([a-z0-9]+)$/i);
        if (!match || !Number(match[1])) return;
        images.push({ slot: Number(match[1]), name, entry: entries[path] });
    });
    images.sort((a, b) => a.slot - b.slot);

    return { folderName: folder, sourceName: source.split('/').pop(), source: entries[source], images };
}

export function parseSourceText(text, options) {
    const raw = String(text || '')
        .replace(/\r\n?/g, '\n')
        .trimStart();
    const frontmatter = raw.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
    const metadata = {};
    if (frontmatter) {
        frontmatter[1].split('\n').forEach(line => {
            const separator = line.indexOf(':');
            if (separator !== -1) {
                const key = line.slice(0, separator).trim();
                if (key === 'corrections' && Object.prototype.hasOwnProperty.call(metadata, key))
                    throw new Error('Duplicate corrections field');
                metadata[key] = line.slice(separator + 1).trim();
            }
        });
        if (Object.prototype.hasOwnProperty.call(metadata, 'corrections'))
            globalThis.F1S_ARTICLE_CORRECTIONS.parse(metadata.corrections);
        const record = { ...metadata, id: options && options.id };
        if (
            Object.prototype.hasOwnProperty.call(metadata, 'categories') ||
            globalThis.F1S_TAXONOMY.isPublicCategory(metadata.category)
        ) {
            record.categories = globalThis.F1S_TAXONOMY.normalizeCategories(metadata.categories || metadata.category);
        }
        const taxonomy = globalThis.F1S_TAXONOMY.getPostTaxonomy(record);
        return {
            tag: taxonomy.tags.join(', '),
            tags: taxonomy.tags,
            category: taxonomy.category,
            categories: taxonomy.categories,
            metadata,
            title: metadata.title || '',
            body: raw.slice(frontmatter[0].length).replace(/^\n+/, '').replace(/\s+$/, ''),
        };
    }

    const lines = raw.split('\n');
    const first = (lines[0] || '').trim().match(/^(\S+)(?:\s+([\s\S]*))?$/) || [];
    let titleIdx = -1;

    for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() !== '') {
            titleIdx = i;
            break;
        }
    }

    const title = titleIdx !== -1 ? lines[titleIdx].trim() : '';
    let body = '';
    if (titleIdx !== -1) {
        const rest = lines.slice(titleIdx + 1);
        while (rest.length && rest[0].trim() === '') rest.shift();
        body = rest.join('\n').replace(/\s+$/, '');
    }

    const legacyTaxonomy = globalThis.F1S_TAXONOMY.getPostTaxonomy({
        id: options && options.id,
        tag: first[1] || '',
        category: first[2] || '',
        title,
    });
    return {
        tag: legacyTaxonomy.tags.join(', '),
        tags: legacyTaxonomy.tags,
        category: legacyTaxonomy.category,
        categories: legacyTaxonomy.categories,
        metadata: {},
        title,
        body,
    };
}

export function buildSourceText(tag, category, title, body, metadata) {
    if (!globalThis.F1S_TAXONOMY.isPublicCategory(category)) {
        throw new Error('Choose a public category before saving the article.');
    }
    const safeTags = globalThis.F1S_TAXONOMY.normalizeTags(tag).join(', ');
    const safeTitle = String(title || 'Untitled').replace(/[\r\n]+/g, ' ');
    const safeBody = (body || '').replace(/\r/g, '');
    if (metadata && Object.prototype.hasOwnProperty.call(metadata, 'corrections'))
        globalThis.F1S_ARTICLE_CORRECTIONS.parse(metadata.corrections);
    const extraFields = Object.keys(metadata || {})
        .filter(
            key => !['tag', 'tags', 'category', 'categories', 'title'].includes(key) && /^[a-zA-Z][\w-]*$/.test(key)
        )
        .map(key => `${key}: ${String(metadata[key]).replace(/[\r\n]+/g, ' ')}`);
    return [
        '---',
        `category: ${category}`,
        `tags: ${safeTags}`,
        `title: ${safeTitle}`,
        ...extraFields,
        '---',
        '',
        safeBody,
        '',
    ].join('\n');
}

// Non-blocking checks for headline hygiene: a repeated adjacent word, a
// shouted (mostly capitals) title, or emoji in the title or heading lines.
// titleIssues() returns stable codes; titleWarnings() renders them in Greek.
const EMOJI = /\p{Extended_Pictographic}/u;

export function titleIssues(title, body) {
    const text = String(title || '').trim();
    const issues = [];
    const repeat = text.match(/(^|[^\p{L}\p{N}])([\p{L}\p{N}]{2,})\s+\2(?![\p{L}\p{N}])/iu);
    if (repeat) issues.push({ code: 'repeat', word: repeat[2] });
    const letters = text.replace(/[^\p{L}]/gu, '');
    const upper = letters.replace(/[^\p{Lu}]/gu, '');
    if (letters.length >= 8 && upper.length / letters.length > 0.6) issues.push({ code: 'caps' });
    if (EMOJI.test(text)) issues.push({ code: 'emoji' });
    const headings = String(body || '')
        .split('\n')
        .filter(line => /^#{1,6}\s/.test(line.trim()));
    if (headings.some(line => EMOJI.test(line))) issues.push({ code: 'heading-emoji' });
    return issues;
}

const TITLE_MESSAGES = {
    repeat: issue => `Ο τίτλος επαναλαμβάνει τη λέξη «${issue.word}».`,
    caps: () => 'Ο τίτλος είναι κυρίως κεφαλαία.',
    emoji: () => 'Ο τίτλος περιέχει emoji.',
    'heading-emoji': () => 'Κάποιοι υπότιτλοι περιέχουν emoji.',
};

export function titleWarnings(title, body) {
    return titleIssues(title, body).map(issue => TITLE_MESSAGES[issue.code](issue));
}

// Distinct F1 Stories destinations the body links to with [text](url): site paths and f1-stories.gr URLs, never
// fragments or other sites. The pattern is inline-markup.js's LINK_PATTERN (the syntax the build renders).
const LINK_PATTERN = /(?<!!)\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;

export function internalLinkCount(body) {
    const seen = {};
    String(body || '').replace(LINK_PATTERN, (match, label, url) => {
        const site = /^https?:\/\/(?:www\.)?f1-stories\.gr(\/[^?#]*)?/i.exec(url);
        const target = site ? site[1] || '/' : /^\/(?!\/)/.test(url) ? url.split(/[?#]/)[0] : '';
        if (target) seen[target.replace(/\/index\.html$/, '/')] = true;
        return match;
    });
    return Object.keys(seen).length;
}

// Advisory: 2–3 contextual links to earlier stories, sections or topic hubs (tools/blog/body-links.js).
export function linkWarnings(body) {
    const count = internalLinkCount(body);
    if (!String(body || '').trim() || count >= 2) return [];
    return [
        (count ? 'Ένας μόνο εσωτερικός σύνδεσμος' : 'Κανένας εσωτερικός σύνδεσμος') +
            ' στο κείμενο. Προτείνονται 2–3 όπου βοηθούν τον αναγνώστη: προς προηγούμενα άρθρα, ενότητες ή θέματα του F1 Stories, π.χ. [Τεχνικά](/blog-module/blog/section/technical/).',
    ];
}

// The article description (`excerpt:`) contract of tools/blog/description.js: the same normalisation,
// grapheme count, issue codes and messages, so the tools block exactly what the build rejects (parity is tested).
export const DESCRIPTION_MAX = 155;
const segmenter =
    typeof Intl === 'object' && Intl.Segmenter ? new Intl.Segmenter('el', { granularity: 'grapheme' }) : null;

export function normalizeExcerpt(value) {
    return String(value == null ? '' : value)
        .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function descriptionLength(value) {
    const text = normalizeExcerpt(value);
    return segmenter ? Array.from(segmenter.segment(text)).length : Array.from(text).length;
}

export function excerptIssues(value) {
    const text = normalizeExcerpt(value);
    if (!text) return [{ code: 'missing' }];
    const issues = [];
    if (/<[a-z!/?]/i.test(text) || /&(?:#\d|#x[\da-f]|[a-z][a-z\d]*;)/i.test(text)) issues.push({ code: 'markup' });
    if ((text.match(/[\p{L}\p{N}]+/gu) || []).length < 3) issues.push({ code: 'short' });
    const length = descriptionLength(text);
    if (length > DESCRIPTION_MAX) issues.push({ code: 'long', length });
    return issues;
}

const EXCERPT_MESSAGES = {
    missing: () =>
        `Λείπει η περιγραφή άρθρου (excerpt). Γράψε μια σύντομη περιγραφή έως ${DESCRIPTION_MAX} χαρακτήρες.`,
    markup: () =>
        'Η περιγραφή περιέχει HTML ή κωδικούς χαρακτήρων (π.χ. &amp;). Γράψε απλό κείμενο, με τους χαρακτήρες όπως είναι.',
    short: () => 'Η περιγραφή είναι πολύ σύντομη. Γράψε τουλάχιστον μία πρόταση για το περιεχόμενο του άρθρου.',
    long: issue =>
        `Η περιγραφή έχει ${issue.length} χαρακτήρες· το όριο είναι ${DESCRIPTION_MAX}. Συντόμευσέ τη κατά ${issue.length - DESCRIPTION_MAX}.`,
};

export function excerptMessage(issue) {
    return EXCERPT_MESSAGES[issue.code](issue);
}

// Removes emoji (and flag/variation-selector/ZWJ residue) from a title.
export function stripEmoji(title) {
    return String(title || '')
        .replace(/(?:[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]|\uFE0F|\u200D)/gu, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/\s+([!?.;:,])/g, '$1')
        .trim();
}
