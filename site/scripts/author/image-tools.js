// Match the public delivery limits before a ZIP or author PR is created.
// Ready originals bypass tools/build/public-article-images.mjs; the build
// still makes responsive variants. Lower quality, then dimensions, only
// when needed to meet the byte budget. Keep fitting WebP bytes unchanged.
export const ARTICLE_IMAGE_POLICY = {
    maxWidth: 1600,
    maxBytes: 300 * 1024,
    qualities: [0.9, 0.82, 0.74, 0.66, 0.58, 0.5],
};

export function sanitizeImageExtension(name) {
    const match = String(name || '')
        .toLowerCase()
        .match(/\.([a-z0-9]+)$/);
    if (!match) return 'jpg';
    return match[1] === 'jpeg' ? 'jpg' : match[1];
}

export function replaceFileExtension(name, nextExt) {
    const base = String(name || 'image').replace(/\.[^.]*$/, '') || 'image';
    return `${base}.${nextExt}`;
}

export function mimeTypeForExtension(ext) {
    switch (String(ext || '').toLowerCase()) {
        case 'webp':
            return 'image/webp';
        case 'jpg':
        case 'jpeg':
            return 'image/jpeg';
        case 'png':
            return 'image/png';
        case 'gif':
            return 'image/gif';
        case 'avif':
            return 'image/avif';
        case 'svg':
            return 'image/svg+xml';
        case 'txt':
            return 'text/plain';
        default:
            return 'application/octet-stream';
    }
}

export function isWebpFile(file) {
    return (
        Boolean(file) &&
        (sanitizeImageExtension(file.name) === 'webp' || String(file.type || '').toLowerCase() === 'image/webp')
    );
}

// Width-capped size with the aspect ratio kept (height rounds, min 1 px).
export function scaledSize(width, height, maxWidth) {
    if (!(width > maxWidth)) return { width, height };
    return { width: maxWidth, height: Math.max(1, Math.round((height * maxWidth) / width)) };
}

// What the ingestion does with an image: keep a WebP that already fits,
// otherwise re-encode (resizing when it is too wide).
export function planArticleImage(info, policy = ARTICLE_IMAGE_POLICY) {
    const target = scaledSize(info.width, info.height, policy.maxWidth);
    const resize = target.width !== info.width;
    const keep = Boolean(info.webp) && !resize && Number(info.bytes || 0) <= policy.maxBytes;
    return { keep, resize, width: target.width, height: target.height };
}

export function loadImageFromFile(file, label) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error(`${label || 'Image'} could not be decoded for WebP conversion.`));
        };
        img.src = url;
    });
}

export function canvasToWebpBlob(canvas, quality, label) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            blob => {
                if (!blob) {
                    reject(new Error(`${label || 'Image'} could not be converted to WebP.`));
                    return;
                }
                // Unsupported canvas encoders fall back to PNG. Never upload
                // those bytes with a WebP filename or MIME type.
                if (blob.type !== 'image/webp') {
                    reject(
                        new Error(
                            `${label || 'Image'}: this browser cannot encode WebP. Please use a browser with WebP encoding support.`
                        )
                    );
                    return;
                }
                resolve(blob);
            },
            'image/webp',
            quality == null ? 0.9 : quality
        );
    });
}

function drawToCanvas(img, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available for WebP conversion.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
}

export async function prepareArticleImage(file, label, policy = ARTICLE_IMAGE_POLICY) {
    if (!file) return file;

    const img = await loadImageFromFile(file, label);
    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;
    if (!width || !height) {
        throw new Error(`${label || 'Image'} has invalid dimensions for WebP conversion.`);
    }

    // Filename/MIME alone can misidentify imported files. Check the actual
    // container before allowing an unchanged upload.
    const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const webp =
        isWebpFile(file) &&
        String.fromCharCode(...signature.subarray(0, 4)) === 'RIFF' &&
        String.fromCharCode(...signature.subarray(8, 12)) === 'WEBP';
    const plan = planArticleImage({ webp, width, height, bytes: file.size }, policy);
    if (plan.keep) return file;

    let targetWidth = plan.width;
    while (true) {
        const targetHeight = Math.max(1, Math.round((height * targetWidth) / width));
        const canvas = drawToCanvas(img, targetWidth, targetHeight);
        let best = null;
        for (const quality of policy.qualities) {
            const blob = await canvasToWebpBlob(canvas, quality, label);
            if (!best || blob.size < best.size) best = blob;
            if (blob.size <= policy.maxBytes) {
                return new File([blob], replaceFileExtension(file.name, 'webp'), {
                    type: 'image/webp',
                    lastModified: file.lastModified || Date.now(),
                });
            }
        }
        // No quality fits: redraw from the original, preserving the aspect
        // ratio and avoiding cumulative resize/encoding loss.
        if (targetWidth <= 1 || !best) {
            throw new Error(`${label || 'Image'} could not fit the publication image budget.`);
        }
        const scale = Math.min(0.8, Math.sqrt(policy.maxBytes / best.size));
        targetWidth = Math.max(1, Math.floor(targetWidth * scale));
    }
}

// Kept name: every tool path that used to only convert now also sizes.
export const ensureWebpFile = prepareArticleImage;
