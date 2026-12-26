#!/usr/bin/env node
import { prepareHubModels } from './race-desk-hubs.mjs';
import { readGatewaySelection } from '../race-desk/gateway-files.mjs';
import { readResultsContexts } from '../race-desk/results-files.mjs';
import { validateResultsOutput } from '../race-desk/results-validation.mjs';
// validate-data-contracts.mjs - fail builds when generated JSON/XML contracts drift.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import taxonomy from '../../site/blog-module/taxonomy.js';
import feed from '../blog/feed.js';
import search from '../../site/blog-module/search-destinations.js';
import { validateRegistry } from '../race-desk/core/index.mjs';
import { createRaceDeskProjection } from '../race-desk/projection.mjs';
import { readTimelineContexts } from '../race-desk/timeline-files.mjs';
import { readPaceContexts } from '../race-desk/pace-files.mjs';
import { validateHubOutput } from '../race-desk/hub-validation.mjs';
import { readHubEvidence } from '../race-desk/hub-files.mjs';
import { pathToFileURL } from 'node:url';
import {
    ASSET_MANIFEST_REL,
    BLOG_SOURCE_CACHE_REL,
    RACE_DESK_LINKS_REL,
    renderedPath,
    resolvePublicPath,
    resolveAssetPath,
} from './asset-sources.mjs';

const { PUBLIC_CATEGORIES, isPublicCategory, normalizeTags } = taxonomy;

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const RENDERED_ROOT = renderedPath(REPO_ROOT, '');
const SITE_ORIGIN = 'https://f1-stories.gr';
const CURRENT_YEAR = new Date().getFullYear();

const FILE_LIMITS = {
    // The full archive grows with publishing (~341 B/article); split the index before it reaches 192 KiB.
    'blog-module/blog-index-data.json': 192 * 1024,
    'blog-module/search-destinations.json': 4 * 1024,
    [BLOG_SOURCE_CACHE_REL]: 1024 * 1024,
    'blog-module/home-latest.json': 16 * 1024,
    [ASSET_MANIFEST_REL]: 256 * 1024,
    'sitemap.xml': 256 * 1024,
    'feed.xml': 128 * 1024,
    'standings/debrief-cache.json': 1024 * 1024,
    'standings/dirty-air-cache.json': 4 * 1024 * 1024,
    'standings/dirty-air/index.json': 32 * 1024,
    'standings/standings-cache.json': 256 * 1024,
};

// Every standings/rounds/*.json is a Jolpica standings pair; one is ~13 KB.
const ROUND_SNAPSHOT_MAX_BYTES = 64 * 1024;

const errors = [];

function relAbs(relPath) {
    return resolvePublicPath(REPO_ROOT, relPath);
}

function addError(label, message) {
    errors.push(`${label}: ${message}`);
}

function assertCondition(condition, label, message) {
    if (!condition) addError(label, message);
}

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim() !== '';
}

function isInteger(value) {
    return Number.isInteger(value);
}

function isIsoDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    const parsed = new Date(`${value}T12:00:00Z`);
    return !Number.isNaN(parsed.getTime());
}

function isIsoDateTime(value) {
    if (!isNonEmptyString(value)) return false;
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && /T/.test(value);
}

function isHttpsUrl(value) {
    try {
        return new URL(value).protocol === 'https:';
    } catch (_) {
        return false;
    }
}

function isPublicRef(value) {
    return typeof value === 'string' && /^\/[^?#\s]+/.test(value);
}

function cleanPublicRef(ref) {
    let clean = String(ref || '')
        .split('#')[0]
        .split('?')[0]
        .trim();
    if (!clean) return '';
    if (/^https?:\/\//i.test(clean)) {
        try {
            const url = new URL(clean);
            if (url.origin !== SITE_ORIGIN) return '';
            clean = url.pathname;
        } catch (_) {
            return '';
        }
    }
    if (!clean.startsWith('/')) return '';
    try {
        return decodeURI(clean.slice(1));
    } catch (_) {
        return clean.slice(1);
    }
}

function publicRefExists(ref) {
    const relPath = cleanPublicRef(ref);
    if (relPath === '') return fs.existsSync(relAbs('index.html'));
    if (!relPath) return false;
    if (fs.existsSync(relAbs(relPath))) return true;
    if (!path.posix.extname(relPath) && fs.existsSync(relAbs(path.posix.join(relPath, 'index.html')))) return true;
    return false;
}

function requireObject(value, label) {
    assertCondition(isPlainObject(value), label, 'must be an object');
    return isPlainObject(value) ? value : {};
}

function requireArray(value, label, options = {}) {
    assertCondition(Array.isArray(value), label, 'must be an array');
    const arr = Array.isArray(value) ? value : [];
    if (!options.allowEmpty) assertCondition(arr.length > 0, label, 'must not be empty');
    if (options.maxLength != null) {
        assertCondition(arr.length <= options.maxLength, label, `must contain at most ${options.maxLength} items`);
    }
    return arr;
}

function requireString(obj, key, label, options = {}) {
    const value = obj ? obj[key] : undefined;
    const ok = options.allowEmpty ? typeof value === 'string' : isNonEmptyString(value);
    assertCondition(ok, label, `${key} must be ${options.allowEmpty ? 'a string' : 'a non-empty string'}`);
    if (typeof value === 'string' && options.maxLength != null) {
        assertCondition(value.length <= options.maxLength, label, `${key} exceeds ${options.maxLength} chars`);
    }
    return typeof value === 'string' ? value : '';
}

function requireInteger(obj, key, label, options = {}) {
    const value = obj ? obj[key] : undefined;
    assertCondition(isInteger(value), label, `${key} must be an integer`);
    if (isInteger(value)) {
        if (options.min != null) assertCondition(value >= options.min, label, `${key} must be >= ${options.min}`);
        if (options.max != null) assertCondition(value <= options.max, label, `${key} must be <= ${options.max}`);
    }
    return isInteger(value) ? value : 0;
}

function validateFileSize(relPath) {
    const abs = relAbs(relPath);
    if (!fs.existsSync(abs)) {
        addError(relPath, 'missing generated file');
        return false;
    }
    const maxBytes = FILE_LIMITS[relPath];
    const bytes = fs.statSync(abs).size;
    if (maxBytes != null && bytes > maxBytes) {
        addError(relPath, `${bytes} bytes exceeds contract limit ${maxBytes}`);
    }
    return true;
}

function readJson(relPath) {
    if (!validateFileSize(relPath)) return null;
    try {
        return JSON.parse(fs.readFileSync(relAbs(relPath), 'utf8'));
    } catch (error) {
        addError(relPath, `invalid JSON: ${error.message}`);
        return null;
    }
}

function validatePublicPath(label, value, options = {}) {
    if (!options.allowExternal) {
        assertCondition(isPublicRef(value), label, 'must be a root-relative public path');
    }
    if (isPublicRef(value) || String(value || '').startsWith(SITE_ORIGIN)) {
        assertCondition(publicRefExists(value), label, `missing referenced file ${value}`);
    }
}

function validateSameOriginPublicUrl(label, value) {
    assertCondition(
        typeof value === 'string' && value.startsWith(`${SITE_ORIGIN}/`),
        label,
        'must be on the production origin'
    );
    assertCondition(publicRefExists(value), label, `missing referenced file ${value}`);
}

function validateDateString(label, value) {
    assertCondition(isIsoDate(value), label, 'must be an ISO date (YYYY-MM-DD)');
}

function validateDateTimeString(label, value) {
    assertCondition(isIsoDateTime(value), label, 'must be an ISO datetime');
}

function validatePostId(label, value) {
    assertCondition(isNonEmptyString(value), label, 'id must be a non-empty string');
    assertCondition(!String(value || '').includes('/'), label, 'id must not contain slashes');
    assertCondition(String(value || '').length <= 80, label, 'id exceeds 80 chars');
}

function validateReadingTime(label, value) {
    assertCondition(/^\d+\s+min$/i.test(String(value || '')), label, 'readingTime must look like "3 min"');
}

function validateCategories(value, label) {
    const categories = requireArray(value, label, { maxLength: PUBLIC_CATEGORIES.length });
    categories.forEach(category =>
        assertCondition(isPublicCategory(category), label, `unknown public category ${category}`)
    );
    assertCondition(new Set(categories).size === categories.length, label, 'categories must be unique');
}

function validateTags(value, label) {
    const tags = requireArray(value, label, { allowEmpty: true, maxLength: 50 });
    tags.forEach(tag => requireString({ tag }, 'tag', label, { maxLength: 200 }));
    assertCondition(
        JSON.stringify(tags) === JSON.stringify(normalizeTags(tags)),
        label,
        'internal tags must be normalized and unique'
    );
}

const RUN_FLAGS = /^(?:[01][0-9a-z]+)(?:,(?:[01][0-9a-z]+))*$/;

function validateCompactBlogIndex() {
    const relPath = 'blog-module/blog-index-data.json';
    const data = requireObject(readJson(relPath), relPath);
    assertCondition(data.v === 2, relPath, 'v must be 2');

    const authors = requireArray(data.a, `${relPath}.a`, { maxLength: 100 });
    const categories = requireArray(data.c, `${relPath}.c`, { maxLength: PUBLIC_CATEGORIES.length });
    assertCondition(
        JSON.stringify(categories) === JSON.stringify(PUBLIC_CATEGORIES),
        relPath,
        'category dictionary must match the ordered public taxonomy'
    );
    const tags = requireArray(data.t, `${relPath}.t`, { allowEmpty: true, maxLength: 2000 });
    tags.forEach((tag, index) => requireString({ tag }, 'tag', `${relPath}.t[${index}]`, { maxLength: 200 }));
    assertCondition(new Set(tags).size === tags.length, relPath, 'internal tag dictionary must be unique');
    authors.forEach((author, index) =>
        requireString({ author }, 'author', `${relPath}.a[${index}]`, { maxLength: 120 })
    );
    categories.forEach((category, index) =>
        requireString({ category }, 'category', `${relPath}.c[${index}]`, { maxLength: 120 })
    );
    let thumbnailFlags = null;
    if (data.h !== undefined) {
        thumbnailFlags = requireString({ thumbnailFlags: data.h }, 'thumbnailFlags', `${relPath}.h`, {
            maxLength: 4096,
        });
        assertCondition(
            /^(?:[01][0-9a-z]+)(?:,(?:[01][0-9a-z]+))*$/.test(thumbnailFlags),
            `${relPath}.h`,
            'thumbnail flags must use alternating 0/1 markers and base36 run lengths'
        );
    }

    let sourceFlags = null;
    if (data.s !== undefined) {
        sourceFlags = requireString({ sourceFlags: data.s }, 'sourceFlags', `${relPath}.s`, {
            allowEmpty: true,
            maxLength: 4096,
        });
        assertCondition(
            sourceFlags === '' || RUN_FLAGS.test(sourceFlags),
            `${relPath}.s`,
            'source flags must use alternating 0/1 markers and base36 run lengths'
        );
    }

    const rows = requireArray(data.p, `${relPath}.p`, { maxLength: 1000 });
    [
        [thumbnailFlags, 'h', 'thumbnail'],
        [sourceFlags, 's', 'source'],
    ].forEach(([flags, key, name]) => {
        if (flags === null || !RUN_FLAGS.test(flags)) return;
        let flagCount = 0;
        flags.split(',').forEach(run => {
            flagCount += parseInt(run.slice(1), 36);
        });
        assertCondition(
            flagCount === rows.length,
            `${relPath}.${key}`,
            `${name} flags describe ${flagCount} posts, expected ${rows.length}`
        );
    });
    const seen = new Set();
    let previousDate = '';

    rows.forEach((row, index) => {
        const label = `${relPath}.p[${index}]`;
        assertCondition(Array.isArray(row), label, 'row must be an array');
        if (!Array.isArray(row)) return;
        assertCondition(
            row.length === 10,
            label,
            'row must contain 10 fields (public categories and separate internal search tags)'
        );

        const id = row[0];
        validatePostId(`${label}[0]`, id);
        assertCondition(!seen.has(id), label, `duplicate id ${id}`);
        seen.add(id);

        requireString({ title: row[1] }, 'title', `${label}[1]`, { maxLength: 260 });
        assertCondition(
            isInteger(row[2]) && row[2] >= 0 && row[2] < authors.length,
            `${label}[2]`,
            'author index out of range'
        );
        validateDateString(`${label}[3]`, row[3]);
        if (previousDate) assertCondition(String(row[3]) <= previousDate, label, 'posts must be sorted newest first');
        previousDate = String(row[3] || '');

        assertCondition(
            isInteger(row[4]) && row[4] >= 0 && row[4] <= 8000,
            `${label}[4]`,
            'thumbnail width must be 0..8000'
        );
        assertCondition(
            isInteger(row[5]) && row[5] > 0 && row[5] <= 8000,
            `${label}[5]`,
            'thumbnail height must be 1..8000'
        );
        requireString({ excerpt: row[6] }, 'excerpt', `${label}[6]`, { maxLength: 320 });
        validateReadingTime(`${label}[7]`, row[7]);

        const categoryIndexes = requireArray(row[8], `${label}[8]`, { maxLength: 20 });
        categoryIndexes.forEach((categoryIndex, categoryOffset) => {
            assertCondition(
                isInteger(categoryIndex) && categoryIndex >= 0 && categoryIndex < categories.length,
                `${label}[8][${categoryOffset}]`,
                'category index out of range'
            );
        });
        assertCondition(
            new Set(categoryIndexes).size === categoryIndexes.length,
            label,
            'category indexes must be unique'
        );
        const tagIndexes = requireArray(row[9], `${label}[9]`, { allowEmpty: true, maxLength: 50 });
        tagIndexes.forEach(tagIndex =>
            assertCondition(
                isInteger(tagIndex) && tagIndex >= 0 && tagIndex < tags.length,
                `${label}[9]`,
                'internal tag index out of range'
            )
        );
        validateTags(
            tagIndexes.map(tagIndex => tags[tagIndex]),
            `${label}.tags`
        );

        validatePublicPath(`${label}.article`, `/blog-module/blog-entries/${encodeURIComponent(id)}/article.html`);
    });
}

function validateIndexPost(post, label, options = {}) {
    requireObject(post, label);
    const idValue = options.homeLatest ? post.id || post.slug : post.id;
    const id = requireString({ id: idValue }, 'id', label, { maxLength: 80 });
    validatePostId(`${label}.id`, id);
    if (options.homeLatest) requireString(post, 'slug', label, { maxLength: 80 });
    requireString(post, 'title', label, { maxLength: 260 });
    if (!options.homeLatest) requireString(post, 'author', label, { maxLength: 120 });
    validateDateString(`${label}.date`, requireString(post, 'date', label, { maxLength: 10 }));
    validatePublicPath(`${label}.thumbnail`, requireString(post, 'thumbnail', label, { maxLength: 240 }));
    requireInteger(post, 'thumbnailWidth', label, { min: 1, max: 8000 });
    requireInteger(post, 'thumbnailHeight', label, { min: 1, max: 8000 });
    requireString(post, 'excerpt', label, { maxLength: 320 });
    if (options.homeLatest) {
        validatePublicPath(`${label}.heroImage`, requireString(post, 'heroImage', label, { maxLength: 240 }));
        requireInteger(post, 'heroImageWidth', label, { min: 1, max: 8000 });
        requireInteger(post, 'heroImageHeight', label, { min: 1, max: 8000 });
        if (post.heroAvif) validatePublicPath(`${label}.heroAvif`, post.heroAvif);
        if (post.deck != null) requireString(post, 'deck', label, { maxLength: 240 });
        if (post.lede != null) requireString(post, 'lede', label, { maxLength: 320 });
    }
    if (!options.homeLatest) {
        validateReadingTime(`${label}.readingTime`, requireString(post, 'readingTime', label, { maxLength: 20 }));
        validateCategories(post.categories, `${label}.categories`);
        validateTags(post.tags, `${label}.tags`);
    }
}

function validateHomeLatest() {
    const relPath = 'blog-module/home-latest.json';
    const posts = requireArray(readJson(relPath), relPath, { maxLength: 4 });
    posts.forEach((post, index) => validateIndexPost(post, `${relPath}[${index}]`, { homeLatest: true }));
}

function validateBlogSourceCache() {
    const relPath = BLOG_SOURCE_CACHE_REL;
    const data = requireObject(readJson(relPath), relPath);
    validateDateTimeString(`${relPath}.lastUpdated`, requireString(data, 'lastUpdated', relPath, { maxLength: 40 }));
    const posts = requireArray(data.posts, `${relPath}.posts`, { maxLength: 1000 });
    const seen = new Set();

    posts.forEach((post, index) => {
        const label = `${relPath}.posts[${index}]`;
        requireObject(post, label);
        const id = requireString(post, 'id', label, { maxLength: 80 });
        validatePostId(`${label}.id`, id);
        assertCondition(!seen.has(id), label, `duplicate id ${id}`);
        seen.add(id);
        requireString(post, 'title', label, { maxLength: 260 });
        requireString(post, 'author', label, { maxLength: 120 });
        validateCategories(post.categories, `${label}.categories`);
        assertCondition(
            Array.isArray(post.categories) && post.categories.includes(post.category),
            label,
            'primary category must belong to public categories'
        );
        validateTags(post.tags, `${label}.tags`);
        validateDateString(`${label}.date`, requireString(post, 'date', label, { maxLength: 10 }));
        validateDateString(`${label}.dateISO`, requireString(post, 'dateISO', label, { maxLength: 10 }));
        validatePublicPath(`${label}.url`, requireString(post, 'url', label, { maxLength: 240 }));
        validatePublicPath(`${label}.image`, requireString(post, 'image', label, { maxLength: 240 }));
        if (post.backgroundImage) validatePublicPath(`${label}.backgroundImage`, post.backgroundImage);
        requireString(post, 'excerpt', label, { maxLength: 700 });
        requireInteger(post, 'comments', label, { min: 0, max: 1000000 });
        requireInteger(post, 'wordCount', label, { min: 0, max: 100000 });
        validateReadingTime(`${label}.readingTime`, requireString(post, 'readingTime', label, { maxLength: 20 }));
        if (post.imageWidth != null) requireInteger(post, 'imageWidth', label, { min: 0, max: 8000 });
        if (post.imageHeight != null) requireInteger(post, 'imageHeight', label, { min: 0, max: 8000 });
        if (post.inputDigest !== undefined)
            assertCondition(/^[0-9a-f]{64}$/.test(post.inputDigest), label, 'inputDigest must be a SHA-256 hex digest');
    });
}

function validateJolpicaStandingsPayload(payload, label) {
    requireObject(payload, label);
    const mrData = requireObject(payload.MRData, `${label}.MRData`);
    const table = requireObject(mrData.StandingsTable, `${label}.MRData.StandingsTable`);
    const lists = requireArray(table.StandingsLists, `${label}.MRData.StandingsTable.StandingsLists`, { maxLength: 2 });
    lists.forEach((list, index) => requireObject(list, `${label}.StandingsLists[${index}]`));
}

function validateStandingsCache() {
    const relPath = 'standings/standings-cache.json';
    const data = requireObject(readJson(relPath), relPath);
    validateDateTimeString(`${relPath}.generatedAt`, requireString(data, 'generatedAt', relPath, { maxLength: 40 }));
    const source = requireObject(data.source, `${relPath}.source`);
    assertCondition(isHttpsUrl(source.driverStandingsUrl), `${relPath}.source`, 'driverStandingsUrl must be HTTPS');
    assertCondition(
        isHttpsUrl(source.constructorStandingsUrl),
        `${relPath}.source`,
        'constructorStandingsUrl must be HTTPS'
    );
    validateJolpicaStandingsPayload(data.driverStandings, `${relPath}.driverStandings`);
    validateJolpicaStandingsPayload(data.constructorStandings, `${relPath}.constructorStandings`);
}

// standings/rounds/<season>-<round>.json: the immutable per-round snapshots that pinned embeds read.
function validateRoundSnapshots() {
    const dir = 'standings/rounds';
    if (!fs.existsSync(relAbs(dir))) {
        addError(dir, 'missing generated directory');
        return;
    }
    const files = fs
        .readdirSync(relAbs(dir))
        .filter(name => name.endsWith('.json'))
        .sort();
    assertCondition(files.length > 0, dir, 'must contain at least one round snapshot');
    files.forEach(name => {
        const relPath = `${dir}/${name}`;
        const match = /^(\d{4})-(\d{1,2})\.json$/.exec(name);
        if (!match) {
            addError(relPath, 'file name must be <season>-<round>.json');
            return;
        }
        const [season, round] = [Number(match[1]), Number(match[2])];
        validateSeason(season, `${relPath} season`);
        assertCondition(round >= 1 && round <= 30, relPath, 'round out of range');
        FILE_LIMITS[relPath] = ROUND_SNAPSHOT_MAX_BYTES;
        const data = requireObject(readJson(relPath), relPath);
        if (!data) return;
        validateDateTimeString(
            `${relPath}.generatedAt`,
            requireString(data, 'generatedAt', relPath, { maxLength: 40 })
        );
        requireString(data, 'raceName', relPath, { maxLength: 120 });
        const source = requireObject(data.source, `${relPath}.source`);
        assertCondition(isHttpsUrl(source.driverStandingsUrl), `${relPath}.source`, 'driverStandingsUrl must be HTTPS');
        assertCondition(
            isHttpsUrl(source.constructorStandingsUrl),
            `${relPath}.source`,
            'constructorStandingsUrl must be HTTPS'
        );
        ['driverStandings', 'constructorStandings'].forEach(key => {
            validateJolpicaStandingsPayload(data[key], `${relPath}.${key}`);
            const table = data[key] && data[key].MRData && data[key].MRData.StandingsTable;
            assertCondition(
                table && String(table.season) === String(season) && String(table.round) === String(round),
                `${relPath}.${key}`,
                'season/round must match the file name'
            );
        });
    });
}

function validateSeason(value, label) {
    assertCondition(
        isInteger(value) && value >= 2024 && value <= CURRENT_YEAR + 1,
        label,
        'season/year out of expected range'
    );
}

function validateTeamColor(value, label) {
    assertCondition(
        /^[0-9a-f]{6}$/i.test(String(value || '')),
        label,
        'teamColor must be a 6-digit hex value without #'
    );
}

function validateDirtyAirCache() {
    const relPath = 'standings/dirty-air-cache.json';
    const data = requireObject(readJson(relPath), relPath);
    assertCondition(data.version === 1, relPath, 'version must be 1');
    validateSeason(data.year, `${relPath}.year`);
    validateDateTimeString(`${relPath}.generatedAt`, requireString(data, 'generatedAt', relPath, { maxLength: 40 }));
    requireInteger(data, 'minisectors', relPath, { min: 1, max: 100 });

    const sessions = requireArray(data.sessions, `${relPath}.sessions`, { allowEmpty: true, maxLength: 30 });
    sessions.forEach((session, index) => {
        const label = `${relPath}.sessions[${index}]`;
        requireObject(session, label);
        requireInteger(session, 'session_key', label, { min: 1 });
        requireString(session, 'location', label, { maxLength: 120 });
        requireString(session, 'session_name', label, { maxLength: 80 });
        requireString(session, 'session_type', label, { maxLength: 80 });
        validateDateTimeString(`${label}.date_start`, requireString(session, 'date_start', label, { maxLength: 40 }));
        validateDateTimeString(`${label}.date_end`, requireString(session, 'date_end', label, { maxLength: 40 }));
        const maxLaps = requireInteger(session, 'maxLaps', label, { min: 0, max: 120 });
        const rows = requireArray(session.rows, `${label}.rows`, { allowEmpty: true, maxLength: 30 });
        requireArray(session.safetyCarSpans, `${label}.safetyCarSpans`, { allowEmpty: true, maxLength: 30 }).forEach(
            (span, spanIndex) => {
                const spanLabel = `${label}.safetyCarSpans[${spanIndex}]`;
                requireObject(span, spanLabel);
                requireInteger(span, 'startLap', spanLabel, { min: 1, max: Math.max(maxLaps, 1) });
                requireInteger(span, 'endLap', spanLabel, { min: 1, max: Math.max(maxLaps, 1) });
            }
        );
        rows.forEach((row, rowIndex) => {
            const rowLabel = `${label}.rows[${rowIndex}]`;
            requireObject(row, rowLabel);
            requireString(row, 'driverNumber', rowLabel, { maxLength: 8 });
            requireInteger(row, 'position', rowLabel, { min: 1, max: 999 });
            requireString(row, 'acronym', rowLabel, { maxLength: 4 });
            requireString(row, 'fullName', rowLabel, { maxLength: 120 });
            requireString(row, 'teamName', rowLabel, { maxLength: 120 });
            validateTeamColor(row.teamColor, `${rowLabel}.teamColor`);
            requireInteger(row, 'completedLaps', rowLabel, { min: 0, max: 120 });
            requireInteger(row, 'totalCells', rowLabel, { min: 0, max: 12000 });
            const counts = requireObject(row.counts, `${rowLabel}.counts`);
            ['clean', 'low', 'heavy', 'drs'].forEach(key => {
                if (counts[key] != null) requireInteger(counts, key, `${rowLabel}.counts`, { min: 0, max: 12000 });
            });
            requireArray(row.timelineSegments, `${rowLabel}.timelineSegments`, {
                allowEmpty: true,
                maxLength: 5000,
            }).forEach((segment, segmentIndex) => {
                const segmentLabel = `${rowLabel}.timelineSegments[${segmentIndex}]`;
                requireObject(segment, segmentLabel);
                assertCondition(
                    ['clean', 'low', 'heavy', 'drs'].includes(segment.key),
                    segmentLabel,
                    'key must be a known dirty-air bucket'
                );
                requireInteger(segment, 'startIndex', segmentLabel, {
                    min: 0,
                    max: Math.max(maxLaps * data.minisectors, 1),
                });
                requireInteger(segment, 'endIndex', segmentLabel, {
                    min: 0,
                    max: Math.max(maxLaps * data.minisectors, 1),
                });
                if (isInteger(segment.startIndex) && isInteger(segment.endIndex)) {
                    assertCondition(
                        segment.endIndex > segment.startIndex,
                        segmentLabel,
                        'endIndex must be greater than startIndex'
                    );
                }
            });
        });
    });
}

// The published split (index + one file per session) must mirror the validated bundle exactly.
function validateDirtyAirSplit() {
    const bundle = readJson('standings/dirty-air-cache.json');
    const index = requireObject(readJson('standings/dirty-air/index.json'), 'standings/dirty-air/index.json');
    if (!bundle || !index) return;
    const label = 'standings/dirty-air';
    ['version', 'year', 'generatedAt', 'minisectors'].forEach(key => {
        assertCondition(index[key] === bundle[key], `${label}/index.json.${key}`, 'must match dirty-air-cache.json');
    });
    const expected = (bundle.sessions || []).filter(session => session && session.rows && session.rows.length);
    const listed = Array.isArray(index.sessions) ? index.sessions : [];
    assertCondition(
        JSON.stringify(listed.map(s => s.session_key)) === JSON.stringify(expected.map(s => s.session_key)),
        `${label}/index.json.sessions`,
        'must list the bundle sessions that have rows, in order'
    );
    const files = new Set(fs.readdirSync(relAbs(label)).filter(name => name !== 'index.json'));
    expected.forEach(session => {
        const name = `${session.session_key}.json`;
        files.delete(name);
        const relPath = `${label}/${name}`;
        if (!fs.existsSync(relAbs(relPath))) {
            addError(relPath, 'missing session file');
            return;
        }
        assertCondition(
            fs.readFileSync(relAbs(relPath), 'utf8') === JSON.stringify(session),
            relPath,
            'must equal the bundle session'
        );
    });
    files.forEach(name => addError(`${label}/${name}`, 'stale session file not in dirty-air-cache.json'));
}

function validateDebriefDriverRow(row, label) {
    requireObject(row, label);
    requireString(row, 'code', label, { maxLength: 4 });
    const hasDriverName = isNonEmptyString(row.fullName);
    const hasTeamName = isNonEmptyString(row.teamName) || isNonEmptyString(row.teamKey);
    assertCondition(hasDriverName || hasTeamName, label, 'row must identify either a driver or a team');
    if (hasDriverName) requireString(row, 'fullName', label, { maxLength: 120 });
    if (row.teamKey != null) requireString(row, 'teamKey', label, { maxLength: 80 });
    if (row.teamName != null) requireString(row, 'teamName', label, { maxLength: 120 });
    if (row.teamColor != null) validateTeamColor(row.teamColor, `${label}.teamColor`);
}

function validateDebriefCache() {
    const relPath = 'standings/debrief-cache.json';
    const data = requireObject(readJson(relPath), relPath);
    assertCondition(data.version === 2, relPath, 'version must be 2');
    validateSeason(data.season, `${relPath}.season`);
    validateDateTimeString(`${relPath}.generatedAt`, requireString(data, 'generatedAt', relPath, { maxLength: 40 }));
    requireObject(data.source, `${relPath}.source`);

    const rounds = requireArray(data.rounds, `${relPath}.rounds`, { allowEmpty: true, maxLength: 30 });
    rounds.forEach((round, index) => {
        const label = `${relPath}.rounds[${index}]`;
        requireObject(round, label);
        requireInteger(round, 'round', label, { min: 1, max: 30 });
        requireString(round, 'grandPrix', label, { maxLength: 160 });
        requireString(round, 'location', label, { maxLength: 120 });
        validateDateString(`${label}.date`, requireString(round, 'date', label, { maxLength: 10 }));
        [
            'singleLap',
            'longRun',
            'tyreDeg',
            'compoundUsage',
            'teamIdealLap',
            'cornerPerformance',
            'racePacePrediction',
        ].forEach(key => {
            requireArray(round[key], `${label}.${key}`, { allowEmpty: true, maxLength: 40 }).forEach((row, rowIndex) =>
                validateDebriefDriverRow(row, `${label}.${key}[${rowIndex}]`)
            );
        });
    });
}

function validateAssetManifest() {
    const relPath = ASSET_MANIFEST_REL;
    const data = requireObject(readJson(relPath), relPath);
    validateDateTimeString(`${relPath}.updatedAt`, requireString(data, 'updatedAt', relPath, { maxLength: 40 }));
    const files = requireObject(data.files, `${relPath}.files`);
    const entries = Object.entries(files);
    assertCondition(entries.length > 0, relPath, 'files must not be empty');

    entries.forEach(([sourcePath, info]) => {
        const label = `${relPath}.files.${sourcePath}`;
        requireObject(info, label);
        const minPath = requireString(info, 'min', label, { maxLength: 240 });
        assertCondition(/^[a-f0-9]{8}$/i.test(String(info.hash || '')), label, 'hash must be 8 hex chars');
        requireInteger(info, 'bytes', label, { min: 1, max: 1024 * 1024 });
        requireInteger(info, 'sourceBytes', label, { min: 1, max: 1024 * 1024 });
        const sourceAbs = resolveAssetPath(REPO_ROOT, sourcePath);
        const minAbs = resolveAssetPath(REPO_ROOT, minPath);
        assertCondition(fs.existsSync(sourceAbs), label, `source file missing: ${sourcePath}`);
        assertCondition(fs.existsSync(minAbs), label, `minified file missing: ${minPath}`);
        if (fs.existsSync(minAbs) && isInteger(info.bytes)) {
            const generatedLength = fs.statSync(minAbs).size;
            assertCondition(generatedLength === info.bytes, label, 'bytes must match minified output length');
        }
    });
}

function validateSitemap() {
    const relPath = 'sitemap.xml';
    if (!validateFileSize(relPath)) return;
    let parsed;
    try {
        parsed = new XMLParser({ ignoreAttributes: false }).parse(fs.readFileSync(relAbs(relPath), 'utf8'));
    } catch (error) {
        addError(relPath, `invalid XML: ${error.message}`);
        return;
    }
    const urls = requireArray(parsed?.urlset?.url, `${relPath}.urlset.url`, { maxLength: 2000 });
    const seen = new Set();
    urls.forEach((entry, index) => {
        const label = `${relPath}.url[${index}]`;
        requireObject(entry, label);
        const loc = requireString(entry, 'loc', label, { maxLength: 300 });
        assertCondition(!seen.has(loc), label, `duplicate loc ${loc}`);
        seen.add(loc);
        validateSameOriginPublicUrl(`${label}.loc`, loc);
        if (entry.lastmod != null) validateDateString(`${label}.lastmod`, entry.lastmod);
    });
}

function validateFeed() {
    const relPath = 'feed.xml';
    if (!validateFileSize(relPath)) return;
    const xml = fs.readFileSync(relAbs(relPath), 'utf8');
    const valid = XMLValidator.validate(xml);
    if (valid !== true) {
        addError(relPath, `invalid XML: ${valid.err.msg}`);
        return;
    }
    const parsed = new XMLParser({ ignoreAttributes: false, isArray: name => name === 'item' }).parse(xml);
    assertCondition(parsed?.rss?.['@_version'] === '2.0', relPath, 'must be RSS 2.0');
    const channel = parsed?.rss?.channel;
    assertCondition(channel?.['atom:link']?.['@_href'] === feed.FEED_URL, relPath, 'missing self link');
    const items = requireArray(channel?.item || [], relPath, { maxLength: feed.FEED_LIMIT, allowEmpty: true });
    const seen = new Set();
    let previousDate = Infinity;
    items.forEach((item, index) => {
        const label = `${relPath}.item[${index}]`;
        requireString(item, 'title', label);
        requireString(item, 'description', label);
        const url = requireString(item, 'link', label);
        validateSameOriginPublicUrl(label, url);
        assertCondition(
            item.guid?.['#text'] === url && String(item.guid?.['@_isPermaLink']) === 'true',
            label,
            'GUID must be the canonical URL'
        );
        assertCondition(!seen.has(url), label, 'duplicate GUID');
        seen.add(url);
        const date = Date.parse(item.pubDate);
        assertCondition(
            Number.isFinite(date) && date <= previousDate && date <= Date.now(),
            label,
            'invalid, future or unordered publication date'
        );
        previousDate = date;
    });
    const posts = JSON.parse(fs.readFileSync(relAbs(BLOG_SOURCE_CACHE_REL), 'utf8')).posts;
    assertCondition(xml === feed.renderFeed(posts), relPath, 'must match the authoritative publishing metadata');
}

async function main() {
    const raceDeskPath = 'data/race-desk/registry.v1.json';
    const previousErrors = errors.length;
    const registry = readJson(raceDeskPath);
    if (errors.length === previousErrors) {
        const result = validateRegistry(registry);
        result.errors.forEach(error => addError(`${raceDeskPath}${error.path ? `:${error.path}` : ''}`, error.message));
        if (result.valid) {
            try {
                const sourceLock = JSON.parse(fs.readFileSync(relAbs('config/ecosystem-sources.json'), 'utf8'));
                const { default: raceDeskLinks } = await import(pathToFileURL(relAbs(RACE_DESK_LINKS_REL)));
                const expectedLinks = createRaceDeskProjection(registry, sourceLock, new Date().getUTCFullYear());
                assertCondition(
                    JSON.stringify(raceDeskLinks) === JSON.stringify(expectedLinks),
                    'standings/core/race-desk-links.generated.js',
                    'must match the reviewed registry and build year; run node tools/build/race-desk-links.mjs'
                );
                const today = taxonomy.athensDay(),
                    currentYear = Number(today.slice(0, 4));
                const { models } = prepareHubModels(REPO_ROOT, { today, currentYear });
                const gateways = readGatewaySelection(REPO_ROOT, registry, models, { today });
                validateResultsOutput(RENDERED_ROOT, readResultsContexts(REPO_ROOT, registry), gateways).forEach(
                    error => addError('race-desk/results', error)
                );
                validateHubOutput(
                    RENDERED_ROOT,
                    registry,
                    sourceLock,
                    currentYear,
                    readHubEvidence(REPO_ROOT),
                    new Map(models.map(m => [m.raceId, m.stories])),
                    new Map(models.map(m => [m.raceId, m.timeline])),
                    new Map(models.map(m => [m.raceId, m.pace])),
                    gateways,
                    REPO_ROOT
                ).forEach(error => addError('race-desk/gp', error));
            } catch (error) {
                addError('standings/core/race-desk-links.generated.js', error.message);
            }
            try {
                readTimelineContexts(REPO_ROOT, registry);
            } catch (error) {
                addError('data/race-desk/timeline.v1.json', error.message);
            }
            try {
                readPaceContexts(REPO_ROOT, registry);
            } catch (error) {
                addError('data/race-desk/pace.v1.json', error.message);
            }
        }
    }
    validateCompactBlogIndex();
    try {
        search.validateIndex(readJson('blog-module/search-destinations.json'));
    } catch (error) {
        addError('blog-module/search-destinations.json', error.message);
    }
    validateHomeLatest();
    validateBlogSourceCache();
    validateStandingsCache();
    validateRoundSnapshots();
    validateDirtyAirCache();
    validateDirtyAirSplit();
    validateDebriefCache();
    validateAssetManifest();
    validateSitemap();
    validateFeed();

    if (errors.length) {
        console.error('Data contract validation failed:');
        errors.slice(0, 120).forEach(error => console.error(`  - ${error}`));
        if (errors.length > 120) console.error(`  ... ${errors.length - 120} more`);
        process.exit(1);
    }

    console.log(
        'Data contracts validated: race desk registry, blog data, standings caches, asset manifest, sitemap, and RSS feed.'
    );
}

await main();
