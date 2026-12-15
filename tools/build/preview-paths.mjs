import fs from 'node:fs';
import path from 'node:path';
import { BLOG_INDEX_REL, PUBLIC_BLOG_ENTRIES_DIR, renderedPath, resolvePublicPath } from './asset-sources.mjs';
import retired from '../blog/retired.js';

const articleRoute = new RegExp(`^${PUBLIC_BLOG_ENTRIES_DIR}/([^/]+)/article\\.html$`, 'i');

function isPublished(root, id) {
    const index = renderedPath(root, BLOG_INDEX_REL);
    return (
        fs.existsSync(index) &&
        JSON.parse(fs.readFileSync(index, 'utf8')).p.some(([publishedId]) => publishedId === id) &&
        fs.existsSync(renderedPath(root, retired.articlePath(id)))
    );
}

export function resolvePreviewPath(root, route) {
    const article = articleRoute.exec(route);
    if (!article) return resolvePublicPath(root, route);
    if (route !== retired.articlePath(article[1])) return null;
    return isPublished(root, article[1]) ? renderedPath(root, route) : null;
}

export function previewArticleRedirect(root, route) {
    const article = articleRoute.exec(route);
    if (!article || route !== retired.articlePath(article[1])) return null;
    const config = path.join(root, 'config/editorial/retired-articles.json');
    if (!fs.existsSync(config)) return null;
    const entry = retired.loadRetired(config).find(({ id }) => id === article[1]);
    return entry && isPublished(root, entry.target) ? new URL(retired.articleUrl(entry.target)).pathname : null;
}
