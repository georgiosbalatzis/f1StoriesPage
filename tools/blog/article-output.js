const { fs, path, utils } = require('./shared');
const { convertHeroImages } = require('./media');
const { projectVariant } = require('./article-variant-cache');

async function convertImage(input, output, format, quality, maxWidth) {
    try {
        await projectVariant(input, output, { format, quality, maxWidth });
        return true;
    } catch (error) {
        console.error(`Error converting image to ${format.toUpperCase()}: ${error.message}`);
        return false;
    }
}

async function prepareHeroImages(entryPath, outputPath) {
    if (outputPath === entryPath) return convertHeroImages(entryPath);

    for (const number of [1, 2]) {
        if (fs.existsSync(path.join(entryPath, `${number}.webp`))) continue;
        const source = utils.findImageByBaseName(entryPath, String(number));
        if (!source) continue;
        const input = path.join(entryPath, source);
        const webp = await convertImage(input, path.join(outputPath, `${number}.webp`), 'webp', 85, 1600);
        if (!webp) throw new Error(`Could not convert ${source} to WebP`);
        if (!fs.existsSync(path.join(entryPath, `${number}.avif`))) {
            const avif = await convertImage(input, path.join(outputPath, `${number}.avif`), 'avif', 60, 1600);
            if (!avif) throw new Error(`Could not convert ${source} to AVIF`);
        }
    }
}

module.exports = { convertImage, prepareHeroImages };
