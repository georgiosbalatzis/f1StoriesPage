import fs from 'node:fs';
import crypto from 'node:crypto';
import { escapeRegex, resolveRepoFile, sha256Short } from './stamp-assets.mjs';

// Source path of the hand-crafted critical block (resolved against manifest).
const CRITICAL_SOURCE = 'styles/critical-common.css';
const ROUTE_CRITICAL_SOURCES = {
    'standings/index.html': 'styles/critical-standings.css'
};

// Marker comments around the injected <style> block. Idempotent: the block
// is replaced in place on every run so re-stamps produce stable output.
const CRITICAL_BEGIN = '<!-- f1s:critical-css:begin -->';
const CRITICAL_END   = '<!-- f1s:critical-css:end -->';

// Marker comments around the font preload block. Idempotent replacement.
const FONTS_BEGIN = '<!-- f1s:fonts-preload:begin -->';
const FONTS_END   = '<!-- f1s:fonts-preload:end -->';

// Load the minified critical CSS from disk so it can be inlined verbatim.
export function loadCriticalCss(manifest) {
    const info = manifest[CRITICAL_SOURCE];
    if (!info) {
        throw new Error(`manifest missing entry for ${CRITICAL_SOURCE} — run build:assets:minify`);
    }
    const abs = resolveRepoFile(info.min);
    if (!fs.existsSync(abs)) {
        throw new Error(`critical CSS build missing at ${abs} — run build:assets:minify`);
    }
    return {
        css: fs.readFileSync(abs, 'utf8'),
        hash: info.hash,
        bytes: info.bytes
    };
}

export function loadRouteCriticalCss(manifest, relPath, commonCritical) {
    const routeSource = ROUTE_CRITICAL_SOURCES[relPath];
    if (!routeSource) return commonCritical;

    const info = manifest[routeSource];
    if (!info) {
        throw new Error(`manifest missing entry for ${routeSource} — run build:assets:minify`);
    }
    const abs = resolveRepoFile(info.min);
    if (!fs.existsSync(abs)) {
        throw new Error(`route critical CSS build missing at ${abs} — run build:assets:minify`);
    }

    const routeCss = fs.readFileSync(abs, 'utf8');
    const css = `${commonCritical.css.trimEnd()}\n${routeCss.trimEnd()}`;
    return {
        css,
        hash: crypto.createHash('sha256').update(css).digest('hex').slice(0, 8),
        bytes: commonCritical.bytes + info.bytes
    };
}

// Replace the existing critical block (if any) or inject a new one right
// before the first <link rel="stylesheet"> inside <head>. Idempotent.
export function injectCritical(html, critical) {
    const block =
        `${CRITICAL_BEGIN}\n` +
        `    <style id="f1s-critical" data-hash="${critical.hash}">${critical.css.trimEnd()}</style>\n` +
        `    ${CRITICAL_END}`;

    const existing = new RegExp(
        escapeRegex(CRITICAL_BEGIN) + '[\\s\\S]*?' + escapeRegex(CRITICAL_END),
        'g'
    );
    if (existing.test(html)) {
        const replaced = html.replace(existing, block);
        return { result: replaced, injected: false, replaced: true };
    }

    // Insert before first <link rel="stylesheet" ...> that points to a local
    // stylesheet (skips bootstrap CDN etc. by requiring no :// in href value,
    // but simplest: just anchor on the first local .min.css link — which
    // post-Phase-1 always exists on these pages).
    const anchor = /([ \t]*)<link rel="stylesheet" href="([^"]*\.min\.css)/;
    const m = html.match(anchor);
    if (!m) {
        return { result: html, injected: false, replaced: false };
    }
    const indent = m[1] || '    ';
    const insertion = `${indent}${block}\n`;
    const result = html.slice(0, m.index) + insertion + html.slice(m.index);
    return { result, injected: true, replaced: false };
}

export function stripCritical(html) {
    const existing = new RegExp(
        `^[ \\t]*${escapeRegex(CRITICAL_BEGIN)}[\\s\\S]*?^[ \\t]*${escapeRegex(CRITICAL_END)}[ \\t]*\\r?\\n?`,
        'gm'
    );
    return html.replace(existing, '').replace(/^<link rel="stylesheet"/gm, '    <link rel="stylesheet"');
}

// Convert a local stylesheet link to the async-preload pattern. External
// hrefs (bootstrap CDN, google fonts, font-awesome CDN) are left alone.
// Skips links that are already in preload form or in <noscript>.
//
// Before:  <link rel="stylesheet" href="/styles.min.css?v=abc123">
// After:   <link rel="preload" as="style" href="/styles.min.css?v=abc123"
//              onload="this.onload=null;this.rel='stylesheet'">
//          <noscript><link rel="stylesheet" href="/styles.min.css?v=abc123"></noscript>
// Swap Google Fonts markup for self-hosted equivalents:
//  1. Drop preconnect links to fonts.googleapis.com + fonts.gstatic.com.
//  2. Replace each <link href="https://fonts.googleapis.com/css2?..."> with
//     a <link rel="stylesheet" href="/styles/fonts.min.css?v=<hash>">
//     (which the later asyncify pass converts to rel=preload).
//  3. Emit a marker-bracketed block of <link rel="preload" as="font">
//     pointing at the primary weights for this page template.
//
// Idempotent: running twice produces the same output.
export function swapFonts(html, fontsInfo, preloadList = []) {
    const swaps = { preconnectDropped: 0, googleLinksSwapped: 0, preloadsInjected: 0 };

    // 1. Drop preconnect to Google Fonts domains.
    html = html.replace(
        /^[ \t]*<link\s+rel="preconnect"\s+href="https:\/\/fonts\.(googleapis|gstatic)\.com"[^>]*>\n/gm,
        () => { swaps.preconnectDropped++; return ''; }
    );

    // 2. Replace Google Fonts <link>s (all three forms: plain stylesheet,
    //    rel=preload async form, and <noscript> fallback) with a single
    //    local fonts.min.css link. Dedupe: first occurrence becomes the
    //    local link, later ones are dropped.
    let emitted = false;
    const fontsLocalHref = `/${fontsInfo.min}?v=${fontsInfo.hash}`;

    const googleFontsLineRe = new RegExp(
        [
            // a) <link rel="stylesheet" href="https://fonts.googleapis.com/...">
            //    or the href-first variant.
            `^([ \\t]*)<link\\s+(?:href="https:\\/\\/fonts\\.googleapis\\.com\\/[^"]+"\\s+rel="stylesheet"|rel="stylesheet"\\s+href="https:\\/\\/fonts\\.googleapis\\.com\\/[^"]+")>\\n`,
            // b) <link rel="preload" href="https://fonts.googleapis.com/..." as="style" onload="...">
            `^([ \\t]*)<link\\s+rel="preload"\\s+href="https:\\/\\/fonts\\.googleapis\\.com\\/[^"]+"\\s+as="style"[^>]*>\\n`,
            // c) <noscript><link href="https://fonts.googleapis.com/..." rel="stylesheet"></noscript>
            `^([ \\t]*)<noscript><link[^>]*https:\\/\\/fonts\\.googleapis\\.com\\/[^>]*><\\/noscript>\\n`
        ].join('|'),
        'gm'
    );

    html = html.replace(googleFontsLineRe, (_m, i1, i2, i3) => {
        swaps.googleLinksSwapped++;
        const indent = i1 || i2 || i3 || '    ';
        if (emitted) return '';
        emitted = true;
        return `${indent}<link rel="stylesheet" href="${fontsLocalHref}">\n`;
    });

    // 3. Inject/refresh preload block for primary font weights.
    if (preloadList.length) {
        const lines = [FONTS_BEGIN];
        for (const rel of preloadList) {
            const abs = resolveRepoFile(rel);
            if (!fs.existsSync(abs)) continue;
            const hash = sha256Short(rel);
            lines.push(`    <link rel="preload" as="font" type="font/woff2" href="/${rel}?v=${hash}" crossorigin>`);
        }
        lines.push(`    ${FONTS_END}`);
        const block = lines.join('\n');

        const existing = new RegExp(
            escapeRegex(FONTS_BEGIN) + '[\\s\\S]*?' + escapeRegex(FONTS_END),
            'g'
        );
        if (existing.test(html)) {
            html = html.replace(existing, block);
            swaps.preloadsInjected = preloadList.length;
        } else {
            // Insert right before the critical-CSS block (or before first
            // local .min.css link as fallback). Anchor to the leading-
            // whitespace + begin-marker so we can reuse its indent.
            const anchor = new RegExp(`^([ \\t]*)${escapeRegex(CRITICAL_BEGIN)}`, 'm');
            const mAnchor = html.match(anchor);
            if (mAnchor) {
                const indent = mAnchor[1] || '    ';
                html = html.replace(
                    anchor,
                    `${indent}${block}\n${indent}${CRITICAL_BEGIN}`
                );
            } else {
                const fallback = /([ \t]*)<link rel="stylesheet" href="[^"]*\.min\.css/;
                const m = html.match(fallback);
                if (m) {
                    const indent = m[1] || '    ';
                    html = html.slice(0, m.index) + `${indent}${block}\n` + html.slice(m.index);
                }
            }
            swaps.preloadsInjected = preloadList.length;
        }
    } else {
        const existing = new RegExp(
            '\\n?[ \\t]*' + escapeRegex(FONTS_BEGIN) + '[\\s\\S]*?' + escapeRegex(FONTS_END) + '\\n?',
            'g'
        );
        html = html.replace(existing, '\n');
        html = html.replace(/(<link rel="preload" as="font" type="font\/woff2" href="\/)(assets\/fonts\/[^"?]+\.woff2)(?:\?v=[a-f0-9]+)?(?=")/g,
            (match, prefix, rel) => fs.existsSync(resolveRepoFile(rel)) ? `${prefix}${rel}?v=${sha256Short(rel)}` : match);
    }

    return { result: html, swaps };
}

function bootstrapPreloadBlock(indent, href) {
    return `${indent}<link rel="stylesheet" href="${href}">\n`;
}

export function swapBootstrapCdn(html, bootstrapInfo) {
    const swaps = { cssSwapped: 0, cssDropped: 0, jsDropped: 0, preconnectDropped: 0 };
    const localHref = `/${bootstrapInfo.min}?v=${bootstrapInfo.hash}`;
    let emitted = html.includes(localHref);

    const cssLineRe = new RegExp(
        [
            // Plain or preload CDN stylesheet line.
            `^([ \\t]*)<link\\s+[^>]*cdn\\.jsdelivr\\.net\\/npm\\/bootstrap@[^"]+\\/dist\\/css\\/bootstrap\\.min\\.css[^>]*>\\n?`,
            // Noscript fallback line for the same CDN stylesheet.
            `^([ \\t]*)<noscript><link[^>]*cdn\\.jsdelivr\\.net\\/npm\\/bootstrap@[^"]+\\/dist\\/css\\/bootstrap\\.min\\.css[^>]*><\\/noscript>\\n?`
        ].join('|'),
        'gm'
    );

    html = html.replace(cssLineRe, (_m, i1, i2) => {
        const indent = i1 || i2 || '    ';
        if (emitted) {
            swaps.cssDropped++;
            return '';
        }
        emitted = true;
        swaps.cssSwapped++;
        return bootstrapPreloadBlock(indent, localHref);
    });

    html = html.replace(
        /^[ \t]*<script\s+[^>]*cdn\.jsdelivr\.net\/npm\/bootstrap@[^"]+\/dist\/js\/bootstrap(?:\.bundle)?\.min\.js[^>]*><\/script>\n?/gm,
        () => {
            swaps.jsDropped++;
            return '';
        }
    );

    const hasJsdelivrResource = html
        .split('\n')
        .some(line => (
            line.includes('cdn.jsdelivr.net/')
            && !/<link\s+[^>]*rel="preconnect"[^>]*href="https:\/\/cdn\.jsdelivr\.net"[^>]*>/i.test(line)
        ));
    if (!hasJsdelivrResource) {
        html = html.replace(
            /^[ \t]*<link\s+[^>]*rel="preconnect"[^>]*href="https:\/\/cdn\.jsdelivr\.net"[^>]*>\n?/gm,
            () => {
                swaps.preconnectDropped++;
                return '';
            }
        );
    }

    return { result: html, swaps };
}
