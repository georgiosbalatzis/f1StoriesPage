const { fs, path } = require('./shared');
const {
    buildStandaloneEmbedHtml,
    extractEmbedPlaceholders,
    getStandaloneEmbedInfo,
    isEmbedPlaceholderToken,
    isStandaloneEmbedLine,
    splitParagraphsAroundStandaloneEmbeds,
    processStandaloneLinkEmbeds,
    resolveEmbedPlaceholders,
} = require('./embeds');
const { buildResponsiveDocTable, processDocumentTables, processEmbeddedCSV } = require('./csv-to-table');
const { formatInline } = require('../../site/blog-module/inline-markup');

// **bold**, *italic* and [link text](https://example.com); shared with the author preview.
function inlineFormat(text) {
    return formatInline(text);
}

function parsePipeTableRow(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed.includes('|')) return null;

    const normalized = trimmed.replace(/^\|\s*/, '').replace(/\s*\|$/, '');

    const cells = normalized.split('|').map(cell => cell.trim());
    return cells.length >= 2 ? cells : null;
}

function isPipeTableDivider(line, expectedCols) {
    const cells = parsePipeTableRow(line);
    if (!cells || cells.length !== expectedCols) return false;
    return cells.every(cell => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function readPipeTable(lines, startIndex) {
    const headers = parsePipeTableRow(lines[startIndex]);
    if (!headers) return null;
    if (startIndex + 1 >= lines.length || !isPipeTableDivider(lines[startIndex + 1], headers.length)) return null;

    const rows = [];
    let i = startIndex + 2;
    while (i < lines.length) {
        const rawLine = lines[i];
        const trimmed = rawLine.trim();
        if (!trimmed) break;

        const row = parsePipeTableRow(rawLine);
        if (!row || isPipeTableDivider(rawLine, headers.length)) break;
        rows.push(row);
        i++;
    }

    return {
        nextIndex: i - 1,
        headers: headers.map(inlineFormat),
        rows: rows.map(row => row.map(inlineFormat)),
    };
}

async function convertTxtToHtml(filePath) {
    try {
        const entryPath = path.dirname(filePath);
        let content = fs
            .readFileSync(filePath, 'utf8')
            .replace(/^\uFEFF/, '')
            .replace(/\r\n?/g, '\n')
            .trimStart();
        const frontMatter = content.match(/^---\n[\s\S]*?\n---(?:\n|$)/);
        if (frontMatter) {
            content = content.slice(frontMatter[0].length);
        } else {
            content = content.split('\n').slice(1).join('\n');
        }

        const { cleanedText, placeholders } = extractEmbedPlaceholders(content, entryPath, true);
        content = cleanedText;

        const lines = content.split('\n');
        let htmlContent = '';
        let currentParagraph = '';
        let leadNextParagraph = false;
        let inList = false;
        let tableIndex = 0;

        function flushParagraph() {
            if (currentParagraph === '') return;
            htmlContent += `<p${leadNextParagraph ? ' data-article-lead="true"' : ''}>${inlineFormat(currentParagraph)}</p>\n`;
            currentParagraph = '';
            leadNextParagraph = false;
        }

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();

            if (line === '') {
                flushParagraph();
                continue;
            }

            if (line === '[lead]') {
                flushParagraph();
                leadNextParagraph = true;
                continue;
            }

            const table = readPipeTable(lines, i);
            if (table) {
                flushParagraph();
                if (inList) {
                    htmlContent += '</ul>\n';
                    inList = false;
                }
                htmlContent += buildResponsiveDocTable(table.headers, table.rows, `txt-table-${tableIndex++}`) + '\n';
                i = table.nextIndex;
                continue;
            }

            if (line.startsWith('# ')) {
                flushParagraph();
                htmlContent += `<h2>${inlineFormat(line.substring(2))}</h2>\n`;
                continue;
            }

            if (line.startsWith('## ')) {
                flushParagraph();
                htmlContent += `<h3>${inlineFormat(line.substring(3))}</h3>\n`;
                continue;
            }

            if (line.startsWith('- ') || line.startsWith('* ')) {
                flushParagraph();

                if (!inList) {
                    htmlContent += '<ul>\n';
                    inList = true;
                }

                htmlContent += `<li>${inlineFormat(line.substring(2))}</li>\n`;

                if (
                    i === lines.length - 1 ||
                    !(lines[i + 1].trim().startsWith('- ') || lines[i + 1].trim().startsWith('* '))
                ) {
                    htmlContent += '</ul>\n';
                    inList = false;
                }
                continue;
            }

            if (isStandaloneEmbedLine(line)) {
                flushParagraph();
                // Emit the embed built from the parsed URL; the raw line is untrusted markup.
                htmlContent += isEmbedPlaceholderToken(line)
                    ? `<p>${line}</p>\n`
                    : `${buildStandaloneEmbedHtml(getStandaloneEmbedInfo(line))}\n`;
                continue;
            }

            currentParagraph = currentParagraph === '' ? line : `${currentParagraph} ${line}`;
        }

        flushParagraph();

        htmlContent = splitParagraphsAroundStandaloneEmbeds(htmlContent);
        htmlContent = processDocumentTables(htmlContent);
        htmlContent = processStandaloneLinkEmbeds(htmlContent);
        htmlContent = processEmbeddedCSV(htmlContent, entryPath);
        return resolveEmbedPlaceholders(htmlContent, placeholders);
    } catch (error) {
        if (error.code === 'BETCAST_SNAPSHOT' || error.code === 'TELEMETRY_FIGURE') throw error;
        console.error(`Error converting document: ${filePath}`, error);
        return '';
    }
}

module.exports = {
    convertTxtToHtml,
};
