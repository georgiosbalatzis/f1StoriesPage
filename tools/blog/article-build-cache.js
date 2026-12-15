const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { sharp, CONFIG } = require('./shared');
const { inputDigest } = require('./input-digest');

// The worker's output precedes variants, cross-article links and stamping. Only that snapshot can be reused.
function articleBuildCache(root) {
    const directory = path.join(root, '.build/article-builds');
    const recipe = createHash('sha256');
    function hashInputs(relative) {
        const absolute = path.join(root, relative);
        if (fs.statSync(absolute).isDirectory()) {
            for (const name of fs.readdirSync(absolute).sort()) {
                if (!name.startsWith('.') && name !== '__tests__') hashInputs(path.join(relative, name));
            }
        } else {
            const bytes = fs.readFileSync(absolute);
            recipe.update(`${relative}\0${bytes.length}\0`).update(bytes);
        }
    }
    for (const relative of [
        'package-lock.json',
        'tools/blog',
        'tools/build/asset-sources.mjs',
        'tools/build/include.mjs',
        'site/index.html',
        'site/partials',
        'site/blog-module/blog/template.html',
        'site/blog-module/taxonomy.js',
        'site/blog-module/inline-markup.js',
        'site/blog-module/widgets/betcast',
        'site/scripts/author/article-corrections.js',
        'config/editorial',
        'data/betcast-snapshots',
    ])
        hashInputs(relative);
    if (fs.existsSync(path.join(root, 'content/articles/data'))) hashInputs('content/articles/data');
    recipe.update(
        JSON.stringify([process.versions.node, sharp.versions, process.env.TELEMETRY_BASE_URL, CONFIG.BETCAST_BASE_URL])
    );
    const revision = recipe.digest('hex');
    const copy = { recursive: true, mode: fs.constants.COPYFILE_FICLONE };
    fs.mkdirSync(directory, { recursive: true });

    return {
        digest: entry => `${revision}:${inputDigest(entry)}`,
        restore(id, digest) {
            const entry = path.join(directory, id);
            let record;
            try {
                record = JSON.parse(fs.readFileSync(path.join(entry, 'post.json'), 'utf8'));
            } catch (error) {
                if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
                throw error;
            }
            const files = path.join(entry, 'files');
            if (record?.digest !== digest || record.post?.id !== id || !fs.existsSync(path.join(files, 'article.html')))
                return null;
            fs.cpSync(files, path.join(CONFIG.RENDERED_ENTRIES_DIR, id), copy);
            return record.post;
        },
        save(post, digest) {
            const entry = path.join(directory, post.id);
            const temporary = fs.mkdtempSync(path.join(directory, '.pending-'));
            try {
                fs.cpSync(path.join(CONFIG.RENDERED_ENTRIES_DIR, post.id), path.join(temporary, 'files'), copy);
                fs.writeFileSync(path.join(temporary, 'post.json'), JSON.stringify({ digest, post }));
                fs.rmSync(entry, { recursive: true, force: true });
                fs.renameSync(temporary, entry);
            } finally {
                fs.rmSync(temporary, { recursive: true, force: true });
            }
        },
        prune(ids) {
            for (const name of fs.readdirSync(directory)) {
                if (!ids.has(name)) fs.rmSync(path.join(directory, name), { recursive: true, force: true });
            }
        },
    };
}

module.exports = { articleBuildCache };
