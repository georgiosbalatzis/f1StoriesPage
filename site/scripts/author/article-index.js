export const STANDARD_FOLDER = /^\d{8}(?:-\d+)?[A-Z]?$/;

export function defaultThumbnailForPost(id) {
    return '/blog-module/blog-entries/' + encodeURIComponent(id || '') + '/1-card.webp';
}

// Decodes a run-length flag string ("12,01" = true, true, false) into
// one boolean per post. Returns null when absent or malformed.
export function decodeRunFlags(flags, count) {
    if (typeof flags !== 'string' || !flags) return null;
    const out = [];
    const runs = flags.split(',');
    for (let i = 0; i < runs.length; i++) {
        const marker = runs[i].charAt(0);
        const length = parseInt(runs[i].slice(1), 36);
        if ((marker !== '0' && marker !== '1') || !length || out.length + length > count) return null;
        for (let j = 0; j < length; j++) out.push(marker === '1');
    }
    return out.length === count ? out : null;
}

export function expandCompactPosts(data) {
    if (!data || data.v !== 2 || !Array.isArray(data.p)) return null;
    const authors = data.a || [];
    const categories = data.c || [];
    const tagDictionary = data.t || [];
    const sourceFlags = decodeRunFlags(data.s, data.p.length);

    return data.p.map((row, rowIndex) => {
        const id = row[0] || '';
        const categoryIndexes = Array.isArray(row[8]) ? row[8] : [];
        const categoryList = categoryIndexes.map(index => categories[index]).filter(Boolean);
        const tags = (Array.isArray(row[9]) ? row[9] : [])
            .map(tag => (typeof tag === 'number' ? tagDictionary[tag] : tag))
            .filter(Boolean);
        const taxonomy = globalThis.F1S_TAXONOMY.getPostTaxonomy({ categories: categoryList, tags });

        return {
            id,
            title: row[1] || '',
            author: authors[row[2]] || 'F1 Stories Team',
            date: row[3] || '',
            dateISO: row[3] || '',
            displayDate: row[3] || '',
            image: defaultThumbnailForPost(id),
            imageWidth: parseInt(row[4], 10) || 400,
            imageHeight: parseInt(row[5], 10) || 188,
            excerpt: row[6] || '',
            readingTime: row[7] || '',
            url: '/blog-module/blog-entries/' + encodeURIComponent(id) + '/article.html',
            tags: taxonomy.tags,
            category: taxonomy.category,
            categories: taxonomy.categories,
            // true/false from the index; null when the index predates the flag.
            hasSource: sourceFlags ? sourceFlags[rowIndex] : null,
        };
    });
}

export function extractPosts(data) {
    const compact = expandCompactPosts(data);
    if (compact) return compact;
    const posts = data && Array.isArray(data.posts) ? data.posts : Array.isArray(data) ? data : [];
    return posts.map(post => ({ ...post, ...globalThis.F1S_TAXONOMY.getPostTaxonomy(post) }));
}

export function mergeInternalMetadata(posts, sourceData) {
    const metadataById = new Map();
    extractPosts(sourceData).forEach(post => {
        metadataById.set(post.id, post);
    });
    return (posts || []).map(post => {
        const source = metadataById.get(post.id);
        return { ...post, tags: source ? source.tags : post.tags || [] };
    });
}

export function sortNewestFirst(posts) {
    return (posts || []).slice().sort((a, b) => (b.dateISO || b.date || '').localeCompare(a.dateISO || a.date || ''));
}

export function filterPosts(posts, filters = {}) {
    const query = String(filters.query || '')
        .trim()
        .toLowerCase();
    const tag = filters.tag || '';
    const category = filters.category || '';
    const author = filters.author || '';

    return (posts || []).filter(post => {
        if (tag && !(post.tags || []).includes(tag)) return false;
        if (category && !(post.categories || [post.category]).includes(category)) return false;
        if (author && post.author !== author) return false;
        if (query) {
            const haystack = [
                post.title || '',
                post.author || '',
                (post.tags || []).join(' '),
                (post.categories || [post.category]).join(' '),
                post.id || '',
            ]
                .join(' ')
                .toLowerCase();
            if (!haystack.includes(query)) return false;
        }
        return true;
    });
}

export function collectFilterOptions(posts) {
    const tags = new Set();
    const categories = new Set();
    const authors = new Set();

    (posts || []).forEach(post => {
        (post.tags || []).forEach(tag => tags.add(tag));
        (post.categories || [post.category]).filter(Boolean).forEach(category => categories.add(category));
        if (post.author) authors.add(post.author);
    });

    return {
        tags: Array.from(tags).sort(),
        categories: globalThis.F1S_TAXONOMY.PUBLIC_CATEGORIES.filter(category => categories.has(category)),
        authors: Array.from(authors).sort(),
    };
}

// Groups posts into the maintenance lanes Housekeeping can prove from the
// index alone. titleIssues is article-source.js titleIssues().
export function maintenanceLanes(posts, titleIssues) {
    const lanes = { emoji: [], caps: [], repeat: [], tags: [], duplicate: [], folder: [] };
    const byTitle = new Map();
    (posts || []).forEach(post => {
        titleIssues(post.title, '').forEach(issue => {
            if (lanes[issue.code]) lanes[issue.code].push(post);
        });
        if (!(post.tags || []).length) lanes.tags.push(post);
        if (!STANDARD_FOLDER.test(post.id || '')) lanes.folder.push(post);
        const key = String(post.title || '')
            .trim()
            .toLowerCase();
        if (key) byTitle.set(key, (byTitle.get(key) || []).concat(post));
    });
    byTitle.forEach(group => {
        if (group.length > 1) lanes.duplicate.push(group);
    });
    return lanes;
}
