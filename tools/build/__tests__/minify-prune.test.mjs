import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pruneStaleMinifiedOutputs } from '../minify.mjs';
import { cleanGeneratedOutputs } from '../clean.mjs';

function makeTempRepo() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'f1s-minify-clean-'));
}

function writeFile(root, rel, content = '') {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
}

test('pruneStaleMinifiedOutputs removes orphaned .min.* and .map files while preserving expected and source files', () => {
    const root = makeTempRepo();
    try {
        writeFile(root, 'styles.css', 'body{}');
        writeFile(root, '.build/assets/styles.min.css', 'body{}');
        writeFile(root, '.build/assets/legacy.min.css', 'old{}');
        writeFile(root, 'blog-module/blog/article-script.js', 'console.log(1);');
        writeFile(root, '.build/assets/blog-module/blog/article-script.min.js', 'console.log(1);');
        writeFile(root, '.build/assets/blog-module/blog/article-script.min.js.map', '{}');
        writeFile(root, '.build/assets/blog-module/blog/article-comments.min.js', 'old');
        writeFile(root, '.build/assets/blog-module/blog/article-comments.min.js.map', '{}');
        writeFile(root, '.build/assets/blog-module/blog/article-rail.min.css', 'old');
        // Untouched directory outside known asset dirs
        writeFile(root, 'vendor/keep.min.js', 'keep');

        const expected = new Set([
            'styles.min.css',
            'blog-module/blog/article-script.min.js',
            'blog-module/blog/article-script.min.js.map',
        ]);
        const removed = pruneStaleMinifiedOutputs(expected, { repoRoot: root });

        assert.deepEqual(removed, [
            'blog-module/blog/article-comments.min.js',
            'blog-module/blog/article-comments.min.js.map',
            'blog-module/blog/article-rail.min.css',
            'legacy.min.css',
        ]);
        assert.ok(fs.existsSync(path.join(root, 'styles.css')));
        assert.ok(fs.existsSync(path.join(root, '.build/assets/styles.min.css')));
        assert.ok(fs.existsSync(path.join(root, '.build/assets/blog-module/blog/article-script.min.js')));
        assert.ok(fs.existsSync(path.join(root, '.build/assets/blog-module/blog/article-script.min.js.map')));
        assert.ok(fs.existsSync(path.join(root, 'vendor/keep.min.js')));
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('cleanGeneratedOutputs removes generated directories and minified outputs without touching tracked sources', () => {
    const root = makeTempRepo();
    try {
        writeFile(root, '.build/cache.json', '{}');
        writeFile(root, 'dist/index.html', '<html></html>');
        writeFile(root, 'styles.css', 'body{}');
        writeFile(root, 'styles.min.css', 'body{}');
        writeFile(root, 'blog-module/blog-data.json', '{}');
        writeFile(root, 'standings/chunks/chunk-123.min.js', '');

        const removed = cleanGeneratedOutputs(root);

        assert.ok(removed.includes('.build'));
        assert.ok(removed.includes('dist'));
        assert.ok(removed.includes('styles.min.css'));
        assert.ok(removed.includes('blog-module/blog-data.json'));
        assert.ok(removed.includes('standings/chunks'));
        assert.ok(fs.existsSync(path.join(root, 'styles.css')));
        assert.ok(!fs.existsSync(path.join(root, 'dist')));
        assert.ok(!fs.existsSync(path.join(root, '.build')));
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
