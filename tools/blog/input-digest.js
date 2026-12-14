// Include committed image variants in the article digest.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { CONFIG } = require('./shared');

function inputDigest(entryPath) {
    const files = fs
        .readdirSync(entryPath)
        .filter(name => !/^(?:\.|~\$)/.test(name) && fs.statSync(path.join(entryPath, name)).isFile());
    const embeds = path.join(entryPath, 'embeds');
    if (fs.existsSync(embeds)) {
        files.push(
            ...fs
                .readdirSync(embeds, { withFileTypes: true })
                .filter(
                    entry =>
                        !entry.isDirectory() &&
                        (/\.f1embed\.json$/i.test(entry.name) ||
                            CONFIG.EMBED_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()))
                )
                .map(entry => `embeds/${entry.name}`)
        );
    }
    const hash = crypto.createHash('sha256');
    for (const rel of files.sort()) {
        const data = fs.readFileSync(path.join(entryPath, rel));
        hash.update(`${rel}\0${data.length}\0`).update(data);
    }
    return hash.digest('hex');
}

module.exports = { inputDigest };
