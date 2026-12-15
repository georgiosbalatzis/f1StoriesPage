const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { inputDigest } = require('../input-digest');
const { classifyEntries } = require('../index');

function workspace(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'f1s-incremental-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
}

function entry(root, id, files) {
    const dir = path.join(root, id);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, data] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), data);
    }
    return dir;
}

test('source, committed media and embed bytes invalidate an article with unchanged timestamps', t => {
    const root = workspace(t);
    const files = {
        'source.txt': 'v1',
        '1.jpg': 'red',
        '1-mobile.webp': 'v1',
        '1.avif': 'v1',
        'race.csv': 'a,b\n1,2',
        'widget.html': '<p>example</p>',
        'embeds/lap.f1embed.json': '{}',
        'embeds/widget.html': '<p>example</p>',
        'embeds/widget.htm': '<p>example</p>',
    };
    const dir = entry(root, '20261025G', files);
    const digest = inputDigest(dir);
    assert.match(digest, /^[0-9a-f]{64}$/);
    for (const [name, original] of Object.entries(files)) {
        const file = path.join(dir, name);
        const before = fs.statSync(file);
        fs.writeFileSync(file, 'changed');
        fs.utimesSync(file, before.atime, before.mtime);
        assert.notEqual(inputDigest(dir), digest, name);
        fs.writeFileSync(file, original);
        assert.equal(inputDigest(dir), digest, 'restoring bytes restores the key');
    }
    assert.equal(inputDigest(entry(root, 'copy', files)), digest);
    fs.unlinkSync(path.join(dir, 'embeds/widget.html'));
    assert.notEqual(inputDigest(dir), digest);
});

test('publication is selected from current inputs, including the authored legacy and gallery cases', t => {
    const root = workspace(t);
    const legacy = { '20250405G': {}, '20250406G': {}, '20250408G': {} };
    const kept = entry(root, '20250405G', { 'article.html': 'legacy' });
    const removed = entry(root, '20250406G', { 'article.html': 'legacy' });
    const noRecord = entry(root, '20250407G', { 'article.html': 'unarchived', '3.webp': 'image' });
    const noHtml = entry(root, '20250408G', { '3.webp': 'image' });
    const source = entry(root, '20261024G', { 'source.txt': 'story', '1.webp': 'image' });
    const gallery = entry(root, '20261025G', { '3.webp': 'image' });
    const scan = () =>
        classifyEntries(
            fs.readdirSync(root).map(id => path.join(root, id)),
            legacy
        );
    assert.deepEqual([...scan().legacyIds], [path.basename(kept), path.basename(removed)]);
    assert.deepEqual(scan().buildable, [source, gallery]);
    fs.rmSync(removed, { recursive: true });
    fs.unlinkSync(path.join(source, 'source.txt'));
    const after = scan();
    assert.deepEqual([...after.legacyIds], [path.basename(kept)]);
    assert.deepEqual(after.buildable, [gallery]);
    assert.deepEqual(
        after.ignored,
        [noRecord, noHtml, source].map(dir => path.basename(dir))
    );
});
