import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sha256Short } from './stamp-html.mjs';
import { generatedAssetPath, repoSourcePath, resolveAssetPath } from './asset-sources.mjs';

const buildRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Bundle the existing production renderer/parser against a browser-only filesystem.
// No production renderer, template or article CSS is changed for preview support.
export async function buildAuthorPreview(root, outRel, manifest = {}) {
    const require = createRequire(path.join(root, 'package.json'));
    const { CONFIG } = require(path.join(root, 'tools/blog/shared.js'));
    const template = fs.readFileSync(resolveAssetPath(root, 'blog-module/blog/template.html'), 'utf8');
    const styles = [...template.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(match => {
        const href = match[1];
        const rel = new URL(href, 'https://preview.invalid').pathname.replace(/^\/+/, '');
        const compiled = manifest[rel];
        if (compiled) return `/${compiled.min}?v=${compiled.hash}`;
        if (!/[?&]v=/.test(href)) return href;
        const file = resolveAssetPath(root, rel);
        if (!fs.existsSync(file)) throw new Error(`Preview stylesheet missing: ${file}`);
        return href.replace(/([?&]v=)[^&#]*/, `$1${sha256Short(path.relative(buildRoot, file))}`);
    });
    const presentation =
        template.slice(template.indexOf('<main id="main"'), template.indexOf('\n    <section class="rr-partners"')) +
        '\n</main>';
    const tableIcon = fs.readFileSync(
        path.join(root, 'node_modules/@fortawesome/fontawesome-free/svgs/solid/table-cells-large.svg'),
        'utf8'
    );
    const spritePath = generatedAssetPath(root, 'images/icons/sprite.svg');
    const sprite = fs.existsSync(spritePath) ? fs.readFileSync(spritePath, 'utf8') : template;
    const symbols =
        [...sprite.matchAll(/<symbol\b[\s\S]*?<\/symbol>/g)].map(match => match[0]).join('') +
        `<symbol id="fa-th-large" viewBox="${tableIcon.match(/viewBox="([^"]+)"/)[1]}">${tableIcon.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>[\s\S]*$/, '')}</symbol>`;
    const media = {};
    const fields = ['type', 'focus', 'alt', 'caption', 'captionLang', 'credit', 'synthetic'];
    for (const [key, record] of Object.entries(
        JSON.parse(fs.readFileSync(path.join(root, 'config/editorial/media-metadata.json'), 'utf8')).images
    )) {
        const file = repoSourcePath(root, `blog-module/blog-entries/${key}.webp`);
        if (!fs.existsSync(file)) continue;
        const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        const value = Object.fromEntries(
            fields.filter(field => record[field] !== undefined).map(field => [field, record[field]])
        );
        // Ambiguous reuse cannot supply a caption or attribution for a new draft.
        if (hash in media && JSON.stringify(media[hash]) !== JSON.stringify(value)) media[hash] = null;
        else media[hash] = value;
    }
    const previewEntry = path
        .relative(root, repoSourcePath(root, 'scripts/author/article-preview.js'))
        .split(path.sep)
        .join('/');
    const previewEnv = repoSourcePath(root, 'scripts/author/preview-environment.js');
    await build({
        absWorkingDir: root,
        entryPoints: [previewEntry],
        outfile: path.join(root, outRel),
        bundle: true,
        platform: 'browser',
        format: 'iife',
        minify: true,
        target: 'es2020',
        charset: 'utf8',
        define: {
            __dirname: JSON.stringify('/pipeline'),
            PREVIEW_TEMPLATE: JSON.stringify(presentation),
            PREVIEW_SYMBOLS: JSON.stringify(symbols),
            PREVIEW_MEDIA: JSON.stringify(media),
            PREVIEW_IFRAME_WHITELIST: JSON.stringify(CONFIG.IFRAME_WHITELIST),
        },
        plugins: [
            {
                name: 'author-preview-browser-adapters',
                setup(plugin) {
                    plugin.onResolve({ filter: /^\.\/shared$/ }, args =>
                        args.importer.includes('/tools/blog/') ? { path: previewEnv } : null
                    );
                    plugin.onResolve({ filter: /^\.\/(betcast|telemetry-figure)$/ }, args => ({
                        path: args.path,
                        namespace: 'preview-limitation',
                    }));
                    plugin.onLoad({ filter: /.*/, namespace: 'preview-limitation' }, () => ({
                        resolveDir: root,
                        contents:
                            'const {unavailable} = require("' +
                            previewEnv +
                            '"); module.exports = {renderBetcastArticleBlock:unavailable,renderBetcastChartBlock:unavailable,renderTelemetryFigure:unavailable};',
                    }));
                    plugin.onResolve({ filter: /\/preview-styles$/ }, () => ({
                        path: 'styles',
                        namespace: 'preview-styles',
                    }));
                    plugin.onLoad({ filter: /.*/, namespace: 'preview-styles' }, () => ({
                        contents: 'module.exports = ' + JSON.stringify(styles),
                    }));
                },
            },
        ],
    });
}
