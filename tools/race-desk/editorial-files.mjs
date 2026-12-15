import fs from 'node:fs';
import path from 'node:path';
import { resolveBlogSourceCache } from '../build/asset-sources.mjs';
import hubs from '../blog/entities/hubs.js';
import taxonomy from '../../site/blog-module/taxonomy.js';
import { selectEditorialAssociations } from './editorial.mjs';

export function readEditorialSelection(
    root,
    registry,
    { posts, today = taxonomy.athensDay(), publicRoot = root } = {}
) {
    const read = file => fs.readFileSync(path.join(root, file));
    const manifest = JSON.parse(read('data/race-desk/editorial.v1.json'));
    const articles = posts ?? JSON.parse(fs.readFileSync(resolveBlogSourceCache(root))).posts;
    const evidenceByPath = {};
    for (const row of Array.isArray(manifest?.associations) ? manifest.associations : []) {
        const file = row?.evidence?.path;
        if (
            typeof file === 'string' &&
            /^content\/articles\/[\p{L}\p{N}-]+\/(?:source\.txt|article\.html)$/u.test(file)
        ) {
            try {
                evidenceByPath[file] = read(file);
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
        }
    }
    const publicArticleIds = new Set();
    for (const post of Array.isArray(articles) ? articles : []) {
        try {
            if (hubs.articleIsPublic(post, publicRoot)) publicArticleIds.add(post.id);
        } catch {
            /* Selector reports invalid article metadata. */
        }
    }
    const result = selectEditorialAssociations({
        manifest,
        registry,
        articles,
        evidenceByPath,
        publicArticleIds,
        today,
    });
    if (result.status !== 'valid') throw new Error(JSON.stringify(result, null, 2));
    return new Map(
        result.races.map(({ raceId, articles: selected }) => [
            raceId,
            selected.map(({ articleId, url, title, date }) => ({ articleId, url, title, date })),
        ])
    );
}
