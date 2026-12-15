import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BLOG_INDEX_REL, PUBLIC_BLOG_ENTRIES_DIR, renderedPath } from '../asset-sources.mjs';
import { previewArticleRedirect, resolvePreviewPath } from '../preview-paths.mjs';
import { startServer as startEmbeds } from '../../qa/embed-qa.mjs';
import { startServer as startDialog } from '../../qa/embed-dialog-qa.mjs';

function workspace(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1s-preview-paths-'));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    return root;
}

function write(file, contents) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
}

test('article preview uses the built index and serves explicit retirements', t => {
    const root = workspace(t);
    const route = id => `${PUBLIC_BLOG_ENTRIES_DIR}/${id}/article.html`;
    write(path.join(root, 'content/articles/current/article.html'), 'unprocessed HTML');
    write(path.join(root, 'content/articles/unarchived/article.html'), 'unpublished HTML');
    write(renderedPath(root, route('unarchived')), 'stale HTML');
    write(renderedPath(root, route('current')), 'published HTML');
    write(renderedPath(root, BLOG_INDEX_REL), JSON.stringify({ p: [['current']] }));
    write(
        path.join(root, 'config/editorial/retired-articles.json'),
        JSON.stringify({
            retired: [
                { id: 'old', target: 'current' },
                { id: 'lost', target: 'unarchived' },
            ],
        })
    );

    assert.equal(resolvePreviewPath(root, route('current')), renderedPath(root, route('current')));
    assert.equal(resolvePreviewPath(root, route('unarchived')), null);
    assert.equal(resolvePreviewPath(root, route('unarchived').replace('article.html', 'ARTICLE.HTML')), null);
    assert.equal(resolvePreviewPath(root, route('old')), null);
    assert.equal(previewArticleRedirect(root, route('old')), '/' + route('current'));
    assert.equal(previewArticleRedirect(root, route('lost')), null);
});

test('both embed servers use rendered routes for the repository and direct files for dist', async t => {
    const root = workspace(t);
    const dist = path.join(root, 'dist');
    const standings = 'standings/index.html';
    const gp = 'race-desk/gp/round/index.html';
    write(renderedPath(root, standings), 'rendered standings');
    write(renderedPath(root, gp), 'rendered round');
    write(path.join(root, 'site', standings), 'unprocessed standings');
    write(path.join(dist, standings), 'artifact standings');

    for (const start of [startEmbeds, startDialog]) {
        for (const location of [root, dist]) {
            const { server, origin } = await start(location, root);
            try {
                const page = await fetch(origin + '/standings/');
                assert.equal(await page.text(), location === root ? 'rendered standings' : 'artifact standings');
                const race = await fetch(origin + '/race-desk/gp/round/');
                assert.equal(race.status, location === root ? 200 : 404);
                if (location === root) assert.equal(await race.text(), 'rendered round');
            } finally {
                await new Promise(resolve => server.close(resolve));
            }
        }
    }
});
