const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const cache = path.join(__dirname, '..', '..', '.build', 'article-variants');
const recipe = createHash('sha256')
    .update(fs.readFileSync(__filename))
    .update(JSON.stringify(sharp.versions))
    .digest('hex');

async function projectVariant(src, dest, { format, maxWidth, box, quality, keepXmp, force }) {
    const bytes = fs.readFileSync(src);
    const key = createHash('sha256')
        .update(JSON.stringify([recipe, format, maxWidth, box, quality, keepXmp]))
        .update(bytes)
        .digest('hex');
    const object = path.join(cache, `${key}.${format}`);
    if (force || !fs.existsSync(object)) {
        fs.mkdirSync(cache, { recursive: true });
        const temporary = fs.mkdtempSync(path.join(cache, '.pending-'));
        try {
            let image = sharp(bytes);
            if (maxWidth) image = image.resize(maxWidth, null, { withoutEnlargement: true });
            if (box) image = image.resize(box.width, box.height, { fit: 'outside', withoutEnlargement: true });
            if (keepXmp) image = image.withXmp(keepXmp);
            const file = path.join(temporary, path.basename(object));
            await image[format]({ quality }).toFile(file);
            fs.renameSync(file, object);
        } finally {
            fs.rmSync(temporary, { recursive: true, force: true });
        }
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(object, dest, fs.constants.COPYFILE_FICLONE);
}

module.exports = { projectVariant };
