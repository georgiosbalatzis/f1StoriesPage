const sourceFs = require('fs');
const { AsyncLocalStorage } = require('node:async_hooks');
const path = require('path');
const mammoth = require('mammoth');
const sourceSharp = require('sharp');
const AdmZip = require('adm-zip');
const {
    BLOG_SOURCE_CACHE_REL,
    PUBLIC_BLOG_ENTRIES_DIR,
    renderedPath,
    resolvePublicPath,
} = require('../build/asset-sources.mjs');
const { AUTHORS } = require('../../site/blog-module/taxonomy');
const { IMAGE_FORMATS, isSourceDocument, hasGalleryImages } = require('./article-inputs');

const REPO_ROOT = path.join(__dirname, '..', '..');
const BLOG_MODULE_DIR = path.join(REPO_ROOT, 'site', 'blog-module');
const CONTENT_DIR = path.join(REPO_ROOT, 'content');
const SOURCE_ENTRIES_DIR = path.join(CONTENT_DIR, 'articles');

const articleFiles = new AsyncLocalStorage();
function withArticleFiles(action) {
    return articleFiles.run(true, action);
}

function articleAssetPath(entryPath, name) {
    if (path.dirname(entryPath) !== SOURCE_ENTRIES_DIR) return path.join(entryPath, name);
    return resolvePublicPath(REPO_ROOT, `${PUBLIC_BLOG_ENTRIES_DIR}/${path.basename(entryPath)}/${name}`);
}

// The shared article renderer uses logical article paths in both the author preview and the Node build.
function articleImageFile(file) {
    if (!articleFiles.getStore() || typeof file !== 'string' || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(file))
        return file;
    return articleAssetPath(path.dirname(file), path.basename(file));
}

const fs = {
    ...sourceFs,
    existsSync: file => sourceFs.existsSync(articleImageFile(file)),
    readdirSync(dir, options) {
        const entries = sourceFs.readdirSync(dir, options);
        if (!articleFiles.getStore() || options || path.dirname(dir) !== SOURCE_ENTRIES_DIR) return entries;
        const output = renderedPath(REPO_ROOT, `${PUBLIC_BLOG_ENTRIES_DIR}/${path.basename(dir)}`);
        if (!sourceFs.existsSync(output)) return entries;
        return [...new Set(entries.concat(sourceFs.readdirSync(output)))];
    },
    writeFileSync(file, ...args) {
        if (
            articleFiles.getStore() &&
            path.basename(file) === 'article.html' &&
            path.dirname(path.dirname(file)) === SOURCE_ENTRIES_DIR
        ) {
            file = renderedPath(
                REPO_ROOT,
                `${PUBLIC_BLOG_ENTRIES_DIR}/${path.basename(path.dirname(file))}/article.html`
            );
            sourceFs.mkdirSync(path.dirname(file), { recursive: true });
        }
        sourceFs.writeFileSync(file, ...args);
    },
};
const sharp = Object.assign((file, ...args) => sourceSharp(articleImageFile(file), ...args), sourceSharp);

const CONFIG = {
    BLOG_MODULE_DIR,
    BLOG_DIR: SOURCE_ENTRIES_DIR,
    RENDERED_ROOT: renderedPath(REPO_ROOT, ''),
    RENDERED_ENTRIES_DIR: renderedPath(REPO_ROOT, PUBLIC_BLOG_ENTRIES_DIR),
    BETCAST_SNAPSHOT_DIR: path.join(REPO_ROOT, 'data', 'betcast-snapshots'),
    BETCAST_BASE_URL: process.env.BETCAST_BASE_URL || 'https://georgiosbalatzis.github.io/BetCastVisualisation/',
    OUTPUT_JSON: path.join(REPO_ROOT, '.build', 'blog-data.json'),
    SOURCE_CACHE_JSON: path.join(REPO_ROOT, BLOG_SOURCE_CACHE_REL),
    OUTPUT_HTML_DIR: renderedPath(REPO_ROOT, 'blog-module/blog'),
    get TEMPLATE_PATH() {
        return resolvePublicPath(REPO_ROOT, 'blog-module/blog/template.html');
    },
    SITEMAP_PATH: renderedPath(REPO_ROOT, 'sitemap.xml'),
    DEFAULT_BLOG_IMAGE: '/blog-module/images/default-blog.jpg',
    IMAGE_FORMATS,
    // Folder-name letter → author (e.g. 20260923G). Derived from the one author list.
    AUTHOR_MAP: Object.fromEntries(AUTHORS.map(author => [author.code, author.name])),
    IFRAME_WHITELIST: [
        'georgiosbalatzis.github.io',
        'f1-stories.gr',
        'www.f1-stories.gr',
        'facebook.com',
        'www.facebook.com',
        'www.youtube.com',
        'youtube.com',
        'open.spotify.com',
        'player.vimeo.com',
        'codepen.io',
        'datawrapper.dwcdn.net',
        'sketchfab.com',
        'www.sketchfab.com',
    ],
    EMBED_EXTENSIONS: ['.html', '.htm'],
};

function hasInlineDataImageTag(html) {
    return /<img\b[^>]*src="data:image\/[^"]+"[^>]*>/i.test(String(html || ''));
}

function assertNoInlineDataImages(html, contextLabel) {
    const match = String(html || '').match(/<img\b[^>]*src="data:image\/[^"]+"[^>]*>/i);
    if (!match) return;

    const snippet = match[0].replace(/\s+/g, ' ').slice(0, 180);
    throw new Error(`Inline data:image article image detected in ${contextLabel}: ${snippet}`);
}

function escapeHtmlAttribute(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeXml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

const imageMetadataCache = new Map();

function publicPathToFsPath(publicPath) {
    const normalized = String(publicPath || '').trim();
    if (!normalized) return null;
    if (normalized.startsWith('/blog-module/blog-entries/')) {
        const suffix = normalized.slice('/blog-module/blog-entries/'.length);
        return articleAssetPath(path.join(CONFIG.BLOG_DIR, path.dirname(suffix)), path.basename(suffix));
    }
    return resolvePublicPath(REPO_ROOT, normalized.startsWith('/') ? normalized : `blog-module/${normalized}`);
}

async function getImageDimensions(absPath) {
    if (!absPath) return null;
    absPath = articleImageFile(absPath);
    if (imageMetadataCache.has(absPath)) return imageMetadataCache.get(absPath);

    const pending = sharp(absPath)
        .metadata()
        .then(meta => {
            if (!meta.width || !meta.height) return null;
            return { width: meta.width, height: meta.height };
        })
        .catch(() => null);

    imageMetadataCache.set(absPath, pending);
    return pending;
}

async function getImageDimensionsForPublicPath(publicPath) {
    const absPath = publicPathToFsPath(publicPath);
    if (!absPath || !fs.existsSync(absPath)) return null;
    return getImageDimensions(absPath);
}

function getCardThumbnailPath(imagePath) {
    if (!imagePath) return CONFIG.DEFAULT_BLOG_IMAGE;
    if (!imagePath.startsWith('/blog-module/blog-entries/')) return imagePath;
    const imageDir = path.posix.dirname(imagePath);
    const imageName = path.posix.basename(imagePath, path.posix.extname(imagePath));
    const cardThumbnail = `${imageDir}/${imageName}-card.webp`;
    const cardThumbnailFsPath = publicPathToFsPath(cardThumbnail);
    return fs.existsSync(cardThumbnailFsPath) ? cardThumbnail : imagePath;
}

const utils = {
    isSourceDocument,

    findSourceDocument(entryFiles) {
        return (
            entryFiles
                .filter(fileName => utils.isSourceDocument(fileName))
                .sort((a, b) => {
                    const extA = path.extname(a).toLowerCase();
                    const extB = path.extname(b).toLowerCase();
                    if (extA !== extB) return extA === '.docx' ? -1 : 1;
                    return a.localeCompare(b);
                })[0] || null
        );
    },

    findImageByBaseName(entryPath, baseName) {
        for (const format of CONFIG.IMAGE_FORMATS) {
            const fileName = `${baseName}.${format}`;
            if (fs.existsSync(articleAssetPath(entryPath, fileName))) return fileName;
        }
        return null;
    },

    createImagePath(folderName, fileName) {
        return `/blog-module/blog-entries/${folderName}/${fileName}`;
    },

    ensureDirectory(dirPath) {
        fs.mkdirSync(dirPath, { recursive: true });
    },

    parseDate(folderName) {
        let year;
        let month;
        let day;
        let fullDate;
        let authorCode;

        if (/^\d{8}[A-Z]?$/.test(folderName)) {
            const dateStr = folderName.substring(0, 8);
            year = dateStr.substring(0, 4);
            month = dateStr.substring(4, 6);
            day = dateStr.substring(6, 8);
            authorCode = folderName.length > 8 ? folderName.substring(8) : null;
        } else if (/^\d{8}-\d+[A-Z]?$/.test(folderName)) {
            const baseName = folderName.split('-')[0];
            year = baseName.substring(0, 4);
            month = baseName.substring(4, 6);
            day = baseName.substring(6, 8);
            authorCode = /[A-Z]$/.test(folderName) ? folderName.charAt(folderName.length - 1) : null;
        } else {
            const match = folderName.match(/(\d{4})(\d{2})(\d{2})/);
            if (match) {
                year = match[1];
                month = match[2];
                day = match[3];
            } else {
                fullDate = new Date();
                year = fullDate.getFullYear();
                month = String(fullDate.getMonth() + 1).padStart(2, '0');
                day = String(fullDate.getDate()).padStart(2, '0');
            }
            authorCode = null;
        }

        fullDate = fullDate || new Date(`${year}-${month}-${day}`);
        return { year, month, day, fullDate, authorCode };
    },

    hasGalleryImages(entryPath, entryFiles = fs.readdirSync(entryPath)) {
        return hasGalleryImages(entryFiles);
    },
};

module.exports = {
    fs,
    path,
    REPO_ROOT,
    articleAssetPath,
    publicPathToFsPath,
    withArticleFiles,
    mammoth,
    sharp,
    AdmZip,
    CONFIG,
    hasInlineDataImageTag,
    assertNoInlineDataImages,
    escapeHtmlAttribute,
    escapeXml,
    getImageDimensions,
    getImageDimensionsForPublicPath,
    getCardThumbnailPath,
    utils,
};
