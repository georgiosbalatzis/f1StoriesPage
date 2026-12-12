const path = require('node:path');

const IMAGE_FORMATS = ['webp', 'jpg', 'jpeg', 'png', 'gif'];
const LEGACY_ARTICLE_ARCHIVE = 'data/blog-legacy-posts.json';

function isSourceDocument(name) {
    if (!name || name.startsWith('~$') || name.startsWith('.')) return false;
    const ext = path.extname(name).toLowerCase();
    return ext === '.docx' || ext === '.txt';
}

function hasGalleryImages(names) {
    return IMAGE_FORMATS.some(format => names.includes(`3.${format}`));
}

function articleInputKind(id, names, archive) {
    if (names.some(isSourceDocument)) return 'source';
    const archived = Object.hasOwn(archive, id);
    const hasHtml = names.includes('article.html');
    if (archived || hasHtml) return archived && hasHtml ? 'legacy' : null;
    return hasGalleryImages(names) ? 'gallery' : null;
}

module.exports = { IMAGE_FORMATS, LEGACY_ARTICLE_ARCHIVE, isSourceDocument, hasGalleryImages, articleInputKind };
