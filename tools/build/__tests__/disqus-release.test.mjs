// Release assertion for the retired comments system. It reads only the finished build (dist/ and the
// rendered articles), so the publisher can run it on an assembled aggregate. The unit tests that need a
// local asset build stay in disqus-removal.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { CONTENT_SECURITY_POLICY, securityHeadersText } from '../security-policy.mjs';
import { BLOG_INDEX_REL, JS_INPUTS, PUBLIC_BLOG_ENTRIES_DIR, renderedPath } from '../asset-sources.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const forbidden = /disqus|disquscdn|article-comments|rr-comments|comments-load-btn|fa-comments/i;

test('all maintained articles and the production artifact exclude retired UI, assets and permissions', () => {
    assert.doesNotMatch(CONTENT_SECURITY_POLICY + securityHeadersText(), /disqus/i);
    assert.ok(!JS_INPUTS.some(file => /article-comments/.test(file)));
    for (const rel of [
        'site/blog-module/blog/template.html',
        'site/blog-module/blog/article-styles.css',
        'site/blog-module/blog/article-editorial.css',
        'site/styles/editorial.css',
    ]) {
        assert.doesNotMatch(fs.readFileSync(path.join(ROOT, rel), 'utf8'), forbidden, rel);
    }
    const dist = path.join(ROOT, 'dist');
    const index = JSON.parse(fs.readFileSync(path.join(dist, BLOG_INDEX_REL), 'utf8'));
    assert.ok(index.p.length > 0);
    for (const [id] of index.p) {
        const rel = `${PUBLIC_BLOG_ENTRIES_DIR}/${id}/article.html`;
        for (const file of [renderedPath(ROOT, rel), path.join(dist, rel)]) {
            const html = fs.readFileSync(file, 'utf8');
            assert.doesNotMatch(html, forbidden, file);
            assert.match(html, /<section class="rr-partners"[\s\S]*?<\/section>\s*<section class="rr-next"/, file);
        }
    }
    for (const rel of fs.readdirSync(dist, { recursive: true })) {
        assert.doesNotMatch(rel, /article-comments|disqus/i);
        if (/\.(?:html|js|css)$|^_headers$/.test(rel))
            assert.doesNotMatch(fs.readFileSync(path.join(dist, rel), 'utf8'), forbidden, rel);
    }
});
