import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicationModels } from '../race-desk/hub-publication.mjs';
import { readHubRegistry, readHubEvidence } from '../race-desk/hub-files.mjs';
import { readResultsContexts } from '../race-desk/results-files.mjs';
import taxonomy from '../../site/blog-module/taxonomy.js';
import { readEditorialSelection } from '../race-desk/editorial-files.mjs';
import { readTimelineContexts } from '../race-desk/timeline-files.mjs';
import { readPaceContexts } from '../race-desk/pace-files.mjs';
import { readGatewaySelection } from '../race-desk/gateway-files.mjs';
import { renderHub } from '../race-desk/hub-render.mjs';
import { expandPageIncludes } from './include.mjs';
import { renderedPath, resolvePublicPath } from './asset-sources.mjs';

function safeDestination(root, relativePath) {
    let current = root;
    for (const part of relativePath.split('/')) {
        current = path.join(current, part);
        let entry;
        try {
            entry = fs.lstatSync(current);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        if (entry?.isSymbolicLink()) throw new Error(`Refusing symlink: ${relativePath}`);
    }
    return current;
}

export function prepareHubModels(
    root,
    { posts, today = taxonomy.athensDay(), currentYear = Number(today.slice(0, 4)), publicRoot = root } = {}
) {
    const registry = readHubRegistry(root);
    const stories = readEditorialSelection(root, registry, { posts, today, publicRoot });
    const timelines = readTimelineContexts(root, registry);
    const paces = readPaceContexts(root, registry);
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'config/ecosystem-sources.json'), 'utf8'));
    const results = readResultsContexts(root, registry);
    const models = createPublicationModels(registry, lock, readHubEvidence(root), { currentYear }).map(model => ({
        ...model,
        stories: stories.get(model.raceId),
        timeline: timelines.get(model.raceId),
        pace: paces.get(model.raceId),
        results: results.get(model.raceId),
    }));
    return { lock, models };
}

export async function writeRaceDeskHubs(root, currentYear, { posts, today = taxonomy.athensDay() } = {}) {
    root = path.resolve(root);
    if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Refusing symlinked repository root');
    currentYear ??= Number(today.slice(0, 4));
    const registry = readHubRegistry(root);
    const { lock, models } = prepareHubModels(root, { posts, today, currentYear });
    const gateways = readGatewaySelection(root, registry, models, { today });
    const siteCandidate = path.join(root, 'site');
    let siteExists = false;
    try {
        const stat = fs.lstatSync(siteCandidate);
        if (stat.isSymbolicLink()) throw new Error('Refusing symlink: site');
        siteExists = stat.isDirectory();
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const siteRoot = siteExists ? siteCandidate : root;
    safeDestination(siteRoot, 'index.html');
    const output = renderedPath(root, '');
    const homePath = safeDestination(root, path.relative(root, renderedPath(root, 'index.html')));
    const home = fs.readFileSync(resolvePublicPath(root, 'index.html'), 'utf8');
    const marker = /<!-- f1s:gp-discovery:begin -->[\s\S]*?<!-- f1s:gp-discovery:end -->/;
    if (!marker.test(home)) throw new Error('Missing homepage GP discovery marker');
    if (
        (home.match(/<!-- f1s:gp-discovery:begin -->/g) || []).length !== 1 ||
        (home.match(/<!-- f1s:gp-discovery:end -->/g) || []).length !== 1
    )
        throw new Error('Duplicate homepage GP discovery marker');
    const prepared = [];
    for (const model of models) {
        const file = model.path.slice(1) + 'index.html';
        const destination = safeDestination(root, path.relative(root, path.join(output, file)));
        const relFromRoot = path.relative(root, path.join(siteRoot, file)).split(path.sep).join('/');
        const html = await expandPageIncludes(
            renderHub({ ...model, gateway: gateways.get(model.raceId) }, { origin: lock.origin }),
            { root, relativePath: relFromRoot }
        );
        prepared.push({ destination, html, page: { file, path: model.path, changefreq: 'monthly', priority: '0.5' } });
    }
    // Only this marked region is generated; the four-product index stays separate.
    const links = models
        .map(
            model =>
                `<li><a href="${model.path}"><span class="desk-index__name">${escapeHtml(model.displayName)}</span><span class="desk-index__what">${model.season}</span></a></li>`
        )
        .join('\n');
    const block = `<!-- f1s:gp-discovery:begin -->\n<section class="desk-index gp-discovery" aria-labelledby="gp-discovery-title"><h3 class="desk-index__title" id="gp-discovery-title">Επιλεγμένα Grand Prix</h3><p class="desk-index__lede">Πρόγραμμα και σύνδεσμοι εργαλείων για επιλεγμένους αγώνες. Δεν αποτελεί πλήρες ημερολόγιο.</p><ol class="desk-index__list">${links}</ol></section>\n<!-- f1s:gp-discovery:end -->`;
    const updated = home.replace(marker, () => block);
    for (const { destination, html } of prepared) {
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        if (!fs.existsSync(destination) || fs.readFileSync(destination, 'utf8') !== html)
            fs.writeFileSync(destination, html);
    }
    if (!fs.existsSync(homePath) || updated !== home) {
        fs.mkdirSync(path.dirname(homePath), { recursive: true });
        fs.writeFileSync(homePath, updated);
    }
    return prepared.map(item => item.page);
}

const escapeHtml = value =>
    String(value).replace(
        /[&<>"']/g,
        char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
    );

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const pages = await writeRaceDeskHubs(root);
    console.log(`Race Desk: ${pages.length} selected GP pages generated.`);
}
