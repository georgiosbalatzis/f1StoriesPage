const { parentPort, workerData, isMainThread } = require('worker_threads');
const {
    fs,
    path,
    mammoth,
    CONFIG,
    withArticleFiles,
    utils,
    assertNoInlineDataImages,
    getImageDimensionsForPublicPath,
} = require('./shared');
const { extractMetadata, stripLeadingArticleBoilerplate } = require('./metadata');
const { convertDocxToHtml } = require('./parse-docx');
const { convertTxtToHtml } = require('./parse-txt');
const { renderArticleHtml } = require('./article-render');
const { countWords, readingTimeFromWords } = require('./reading-time');
const { articleDescription } = require('./description');
const { convertImage, prepareHeroImages } = require('./article-output');
const { getPostTaxonomy } = require('../../site/blog-module/taxonomy');
const {
    processImages,
    extractImagesFromDocx,
    processContentImages,
    processImageInsertTags,
    createImageGallery,
    mergeConsecutiveFigures,
    isImagesOnlyContent,
    appendOrphanContentImagesGallery,
} = require('./media');

async function processBlogEntry(entryPath, outputPath = entryPath) {
    const folderName = path.basename(entryPath);

    let entryFiles;
    try {
        entryFiles = fs.readdirSync(entryPath);
    } catch (error) {
        console.error(`Error reading directory ${entryPath}:`, error);
        return null;
    }

    const docFile = utils.findSourceDocument(entryFiles);
    const isDocx = /\.docx$/i.test(docFile || '');
    const isImageOnlyGallery = !docFile && utils.hasGalleryImages(entryPath, entryFiles);

    if (!docFile && !isImageOnlyGallery) {
        console.warn(`⚠️ No document found in ${entryPath}`);
        return null;
    }

    if (isImageOnlyGallery) console.log(`📷 Image-only gallery detected: ${folderName}`);

    let extractedImages = [];
    if (outputPath !== entryPath) {
        fs.rmSync(outputPath, { recursive: true, force: true });
        utils.ensureDirectory(outputPath);
    }
    if (docFile) {
        const docPath = path.join(entryPath, docFile);
        try {
            fs.accessSync(docPath, fs.constants.R_OK);
        } catch (error) {
            console.error(`File ${docPath} is not readable:`, error);
            return null;
        }

        if (isDocx) {
            const mediaFiles = await extractImagesFromDocx(docPath, outputPath);
            for (let i = 0; i < mediaFiles.length; i++) {
                const imageNumber = i + 3;
                const src = mediaFiles[i].extracted;
                await convertImage(src, path.join(outputPath, `${imageNumber}.webp`), 'webp', 80, 1600);
                await convertImage(src, path.join(outputPath, `${imageNumber}.avif`), 'avif', 60, 1600);
                await convertImage(src, path.join(outputPath, `${imageNumber}-sm.webp`), 'webp', 80, 800);
                await convertImage(src, path.join(outputPath, `${imageNumber}-sm.avif`), 'avif', 60, 800);
                extractedImages.push({ fileName: `${imageNumber}.webp` });
            }

            const extractDir = path.join(outputPath, 'extracted');
            if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
        }
    }

    await prepareHeroImages(entryPath, outputPath);
    const images = processImages(entryPath, folderName);

    let rawContent = '';
    if (docFile) {
        const docPath = path.join(entryPath, docFile);
        if (isDocx) {
            try {
                const textResult = await mammoth.extractRawText({ path: docPath });
                rawContent = textResult.value;
            } catch (error) {
                console.error(`Error extracting text from docx: ${docPath}`, error);
                rawContent = 'Error extracting text';
            }
        } else {
            try {
                rawContent = fs.readFileSync(docPath, 'utf8');
            } catch (error) {
                console.error(`Error reading text file: ${docPath}`, error);
                rawContent = 'Error reading file';
            }
        }
    }

    const { year, month, day, fullDate, authorCode } = utils.parseDate(folderName);
    const authorName = authorCode ? CONFIG.AUTHOR_MAP[authorCode] : null;
    const metadata = docFile
        ? extractMetadata(docFile, rawContent)
        : {
              title: `Gallery — ${fullDate.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`,
              author: 'F1 Stories Team',
              tag: 'Images',
              category: 'Gallery',
          };
    if (authorName) metadata.author = authorName;

    let content = '';
    if (docFile) {
        const docPath = path.join(entryPath, docFile);
        content = await (isDocx ? convertDocxToHtml : convertTxtToHtml)(docPath);
        content = stripLeadingArticleBoilerplate(content, metadata);
        content = await processContentImages(content, folderName, extractedImages, metadata.title);
        content = await processImageInsertTags(content, images, folderName, metadata.title);
    }

    const hasContentImages = Object.keys(images).some(key => key.startsWith('image'));
    if (hasContentImages && isImagesOnlyContent(content)) {
        content = await createImageGallery(images, folderName, metadata.title);
        metadata.tag = 'Images';
        metadata.category = 'Gallery';
    } else if (docFile) {
        content = await mergeConsecutiveFigures(content, folderName, metadata.title);
        content = await appendOrphanContentImagesGallery(content, folderName, metadata.title);
    }

    if (outputPath !== entryPath) {
        content = content.replace(/<figcaption>Image (\d+)<\/figcaption>/g, '<figcaption>Εικ. $1</figcaption>');
    }

    assertNoInlineDataImages(content, folderName);

    const plainText = content
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const wordCount = countWords(plainText);
    const readingTime = readingTimeFromWords(wordCount);

    const primaryImage = images.thumbnail || images.background || CONFIG.DEFAULT_BLOG_IMAGE;
    const headerImage = images.background || images.thumbnail || CONFIG.DEFAULT_BLOG_IMAGE;
    const primaryImageDimensions = await getImageDimensionsForPublicPath(primaryImage);
    const headerImageDimensions = await getImageDimensionsForPublicPath(headerImage);
    const postData = {
        id: folderName,
        title: metadata.title,
        author: metadata.author || 'F1 Stories Team',
        date: `${year}-${month}-${day}`,
        dateISO: `${year}-${month}-${day}`,
        displayDate: fullDate.toLocaleDateString('el-GR', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
        }),
        image: primaryImage,
        backgroundImage: headerImage,
        ...articleDescription(metadata, content),
        // Optional `publishedAtISO` / `updatedDateISO` front matter: editor-recorded instants, validated by article-dates.js.
        ...Object.fromEntries(
            ['draft', 'published', 'status', 'publishedAtISO', 'updatedDateISO', 'corrections']
                .filter(key => metadata[key] !== undefined)
                .map(key => [key, metadata[key]])
        ),
        // Optional front matter contract for transparent article citations:
        // `sources: Label | https://example.com; Another source | https://…`
        // The renderer validates URLs before anything reaches public HTML.
        sources: metadata.sources || '',
        // Optional front matter `homeImage: graphic`: the lead image is artwork with printed type or a diagram,
        // so the homepage's technical spread starts it after its mast. Absent for every photograph.
        ...(String(metadata.homeImage || '').toLowerCase() === 'graphic' ? { homeImage: 'graphic' } : {}),
        comments: 0,
        url: `/blog-module/blog-entries/${folderName}/article.html`,
        ...getPostTaxonomy({ ...metadata, id: folderName }),
        wordCount,
        readingTime,
        content,
        imageWidth: primaryImageDimensions && primaryImageDimensions.width ? primaryImageDimensions.width : 848,
        imageHeight: primaryImageDimensions && primaryImageDimensions.height ? primaryImageDimensions.height : 400,
        backgroundImageWidth: headerImageDimensions && headerImageDimensions.width ? headerImageDimensions.width : 848,
        backgroundImageHeight:
            headerImageDimensions && headerImageDimensions.height ? headerImageDimensions.height : 400,
    };

    await renderArticleHtml(postData, entryPath, folderName);

    return postData;
}

if (!isMainThread) {
    const { entryPath } = workerData;
    (async () => {
        try {
            const postData = await withArticleFiles(() => processBlogEntry(entryPath, workerData.outputPath));
            parentPort.postMessage({ ok: true, postData, entryPath });
        } catch (error) {
            parentPort.postMessage({ ok: false, error: error.message, entryPath });
        }
    })();
}

module.exports = {
    processBlogEntry,
};
