#!/usr/bin/env node
// lighthouse-guard.mjs - serve dist/, run Lighthouse, and enforce route budgets.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const { Launcher, launch } = require('chrome-launcher');

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const DEFAULT_ROOT = path.join(REPO_ROOT, 'dist');
const DEFAULT_BUDGET = path.join(REPO_ROOT, 'config', 'budgets', 'lighthouse-budget.json');
const STORAGE_KEY = 'f1stories-cookie-consent-v1';
// Fresh consent behavior is covered by consent-guard.mjs; Lighthouse budgets audit the settled page layout.
const LIGHTHOUSE_CONSENT = {
    ts: 0,
    essential: true,
    analytics: false,
};
const MIME_TYPES = new Map([
    ['.avif', 'image/avif'],
    ['.css', 'text/css; charset=utf-8'],
    ['.html', 'text/html; charset=utf-8'],
    ['.ico', 'image/x-icon'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
    ['.map', 'application/json; charset=utf-8'],
    ['.png', 'image/png'],
    ['.svg', 'image/svg+xml; charset=utf-8'],
    ['.txt', 'text/plain; charset=utf-8'],
    ['.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['.webp', 'image/webp'],
    ['.woff2', 'font/woff2'],
    ['.xml', 'application/xml; charset=utf-8'],
]);

function parseArgs(argv) {
    const args = {
        budgetPath: process.env.LIGHTHOUSE_BUDGET_PATH || DEFAULT_BUDGET,
        keepJson: process.env.LIGHTHOUSE_KEEP_JSON === '1',
        outputDir: process.env.LIGHTHOUSE_OUTPUT_DIR || '',
        root: process.env.LIGHTHOUSE_ROOT || DEFAULT_ROOT,
    };

    for (let i = 2; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--budget') args.budgetPath = path.resolve(argv[++i]);
        else if (arg === '--root') args.root = path.resolve(argv[++i]);
        else if (arg === '--output-dir') args.outputDir = path.resolve(argv[++i]);
        else if (arg === '--keep-json') args.keepJson = true;
    }

    return args;
}

export function loadBudget(budgetPath) {
    if (!fs.existsSync(budgetPath)) {
        throw new Error(`Lighthouse budget not found: ${path.relative(REPO_ROOT, budgetPath)}`);
    }
    const budget = JSON.parse(fs.readFileSync(budgetPath, 'utf8'));
    if (!Array.isArray(budget.routes) || !budget.routes.length) {
        throw new Error(`${path.relative(REPO_ROOT, budgetPath)} must define at least one route`);
    }
    return budget;
}

function isInside(root, filePath) {
    const rel = path.relative(root, filePath);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function resolveRequest(root, requestUrl) {
    const url = new URL(requestUrl, 'http://127.0.0.1');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';

    const direct = path.resolve(root, `.${pathname}`);
    if (!isInside(root, direct)) return null;
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;

    if (!path.extname(direct)) {
        const index = path.join(direct, 'index.html');
        if (isInside(root, index) && fs.existsSync(index) && fs.statSync(index).isFile()) return index;
    }

    return null;
}

// Text is gzipped as GitHub Pages serves it, so timings and byte budgets match production.
const GZIP_TYPES = new Set(['.css', '.html', '.js', '.json', '.map', '.svg', '.txt', '.webmanifest', '.xml']);

function sendFile(req, res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME_TYPES.get(ext) || 'application/octet-stream';
    const headers = { 'cache-control': 'no-store', 'content-type': type };
    if (GZIP_TYPES.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        headers['content-encoding'] = 'gzip';
        headers.vary = 'Accept-Encoding';
        res.writeHead(200, headers);
        fs.createReadStream(filePath).pipe(zlib.createGzip()).pipe(res);
        return;
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
}

function sendStorageSeedPage(res) {
    res.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'text/html; charset=utf-8',
    });
    res.end('<!doctype html><meta charset="utf-8"><title>Lighthouse storage seed</title>');
}

export function startServer(root) {
    if (!fs.existsSync(path.join(root, 'index.html'))) {
        throw new Error(
            `Public artifact missing at ${path.relative(REPO_ROOT, root)}. Run npm run build:public first.`
        );
    }

    const server = http.createServer((req, res) => {
        if (!req.url || !['GET', 'HEAD'].includes(req.method || '')) {
            res.writeHead(405);
            res.end('Method not allowed');
            return;
        }

        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/__f1stories-lighthouse-storage.html') {
            sendStorageSeedPage(res);
            return;
        }

        const filePath = resolveRequest(root, req.url);
        if (!filePath) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
        }

        if (req.method === 'HEAD') {
            res.writeHead(200);
            res.end();
            return;
        }
        sendFile(req, res, filePath);
    });

    return new Promise((resolve, reject) => {
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            resolve({ server, origin: `http://127.0.0.1:${address.port}` });
        });
    });
}

function lighthouseBin() {
    const bin = process.platform === 'win32' ? 'lighthouse.cmd' : 'lighthouse';
    return path.join(REPO_ROOT, 'node_modules', '.bin', bin);
}

function splitChromeFlags(flags) {
    return String(flags || '')
        .split(/\s+/)
        .map(flag => flag.trim())
        .filter(Boolean);
}

function chromeFlags() {
    if (process.env.LIGHTHOUSE_CHROME_FLAGS) {
        return splitChromeFlags(process.env.LIGHTHOUSE_CHROME_FLAGS);
    }
    return ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage'];
}

function getChromePath() {
    if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
    if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
    return Launcher.getFirstInstallation();
}

async function closeBrowser(browser) {
    if (!browser) return;
    try {
        await browser.disconnect();
    } catch (_) {}
}

export async function closeChrome(chrome) {
    if (!chrome) return;
    try {
        await chrome.kill();
    } catch (_) {}
}

export async function launchAuditChrome(userDataDir, extraFlags = []) {
    const chromePath = getChromePath();
    if (!chromePath) throw new Error('Chrome not found. Set CHROME_PATH or PUPPETEER_EXECUTABLE_PATH.');
    return launch({
        chromePath,
        chromeFlags: [...chromeFlags(), ...extraFlags],
        userDataDir,
        logLevel: 'silent',
    });
}

export async function seedAuditConsent(chrome, origin) {
    let browser;
    let page;
    try {
        browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${chrome.port}` });
        page = await browser.newPage();
        await page.goto(new URL('/__f1stories-lighthouse-storage.html', origin).toString(), {
            waitUntil: 'domcontentloaded',
        });
        await page.evaluate(
            (key, consent) => {
                localStorage.setItem(key, JSON.stringify(consent));
            },
            STORAGE_KEY,
            LIGHTHOUSE_CONSENT
        );
    } finally {
        if (page) {
            try {
                await page.close();
            } catch (_) {}
        }
        await closeBrowser(browser);
    }
}

// Every public route registers the service worker. With --disable-storage-reset (kept so the
// consent seed survives), it would serve each later audit from Cache Storage and zero out the
// byte budgets, so every run starts without SW state; localStorage (consent) is left alone.
export async function clearServiceWorkers(chrome, origin) {
    let browser;
    let page;
    try {
        browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${chrome.port}` });
        page = await browser.newPage();
        const session = await page.createCDPSession();
        await session.send('Storage.clearDataForOrigin', { origin, storageTypes: 'service_workers,cache_storage' });
    } finally {
        if (page) {
            try {
                await page.close();
            } catch (_) {}
        }
        await closeBrowser(browser);
    }
}

// A route path of "latest-article" resolves to the newest published article, as qa:visual does.
const LATEST_ARTICLE = 'latest-article';

export function latestArticlePath(root) {
    // The compact index is newest first; row[0] is the article id.
    const index = JSON.parse(fs.readFileSync(path.join(root, 'blog-module', 'blog-index-data.json'), 'utf8'));
    const id = index.p && index.p[0] && index.p[0][0];
    if (!id) throw new Error('latest-article route: blog-index-data.json has no posts');
    return `/blog-module/blog-entries/${encodeURIComponent(id)}/article.html`;
}

function slug(value) {
    return (
        String(value || 'route')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'route'
    );
}

function runCommand(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            cwd: REPO_ROOT,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', chunk => {
            stdout += chunk;
        });
        child.stderr.on('data', chunk => {
            stderr += chunk;
        });
        child.on('error', reject);
        child.on('close', code => {
            if (code === 0) {
                resolve({ stdout, stderr });
                return;
            }
            const err = new Error(`Lighthouse exited with code ${code}`);
            err.stdout = stdout;
            err.stderr = stderr;
            reject(err);
        });
    });
}

export async function runLighthouse(route, origin, budget, outputDir, chromePort, run) {
    const outputPath = path.join(outputDir, `${slug(route.name)}-${run}.json`);
    const routePath = String(route.path || '/').startsWith('/') ? route.path : `/${route.path}`;
    const url = new URL(routePath, origin).toString();
    const categories = (budget.onlyCategories || ['performance', 'accessibility', 'best-practices', 'seo']).join(',');
    const throttlingMethod = process.env.LIGHTHOUSE_THROTTLING_METHOD || budget.throttlingMethod || 'provided';
    const args = [
        url,
        '--quiet',
        `--only-categories=${categories}`,
        `--throttling-method=${throttlingMethod}`,
        '--output=json',
        `--output-path=${outputPath}`,
    ];
    // Lighthouse 12 emulates mobile by default and rejects --preset=mobile.
    if (budget.preset && budget.preset !== 'mobile') args.push(`--preset=${budget.preset}`);

    if (chromePort) {
        args.push(`--port=${chromePort}`, '--disable-storage-reset');
    } else {
        args.push(`--chrome-flags=${chromeFlags().join(' ')}`);
    }

    await runCommand(lighthouseBin(), args);

    return JSON.parse(fs.readFileSync(outputPath, 'utf8'));
}

function score(lhr, id) {
    const value = lhr.categories?.[id]?.score;
    return Number.isFinite(value) ? Math.round(value * 100) : null;
}

function auditValue(lhr, id) {
    const value = lhr.audits?.[id]?.numericValue;
    return Number.isFinite(value) ? value : null;
}

function fmtMs(value) {
    return value == null ? '-' : `${Math.round(value)}ms`;
}

function fmtBytes(value) {
    if (value == null) return '-';
    return value < 1024 ? `${Math.round(value)}B` : `${(value / 1024).toFixed(1)}KB`;
}

function fmtScore(value) {
    return value == null ? '-' : String(value);
}

function fmtCls(value) {
    return value == null ? '-' : value.toFixed(3);
}

export function routeMetrics(lhr) {
    const metrics = {
        performance: score(lhr, 'performance'),
        accessibility: score(lhr, 'accessibility'),
        'best-practices': score(lhr, 'best-practices'),
        seo: score(lhr, 'seo'),
        'largest-contentful-paint': auditValue(lhr, 'largest-contentful-paint'),
        'cumulative-layout-shift': auditValue(lhr, 'cumulative-layout-shift'),
        'total-blocking-time': auditValue(lhr, 'total-blocking-time'),
        'dom-size': auditValue(lhr, 'dom-size') ?? auditValue(lhr, 'dom-size-insight'),
        'lcp-image-bytes': auditValue(lhr, 'largest-contentful-paint-element'),
    };
    // Lighthouse 12 reports lowercase resource types and plain-string request entities.
    const resources = lhr.audits?.['resource-summary']?.details?.items || [];
    const bytesOf = type => resources.find(item => item.resourceType === type)?.transferSize ?? null;
    metrics['initial-js-bytes'] = bytesOf('script');
    metrics['route-css-bytes'] = bytesOf('stylesheet');
    const firstParty = (lhr.entities || []).find(entity => entity.isFirstParty)?.name;
    metrics['third-party-requests'] = (lhr.audits?.['network-requests']?.details?.items || []).filter(
        item => firstParty && item.entity && item.entity !== firstParty
    ).length;
    return metrics;
}

// Uncompressed bytes of the CSS a document carries inline. route-css-bytes counts only external stylesheet transfers
// (compressed), which reads near zero once public-artifact.mjs inlines the head stylesheets (inline-head-css.mjs).
export function inlineCssBytes(html) {
    return [...String(html || '').matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].reduce(
        (sum, match) => sum + Buffer.byteLength(match[1]),
        0
    );
}

// Median per metric across runs; Lighthouse varies run to run.
export function medianMetrics(runs) {
    const median = values => {
        const sorted = values.filter(value => value != null).sort((a, b) => a - b);
        return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
    };
    return Object.fromEntries(Object.keys(runs[0]).map(id => [id, median(runs.map(run => run[id]))]));
}

export function evaluateRoute(route, metrics) {
    const thresholds = route.thresholds || {};
    const failures = [];
    for (const [id, threshold] of Object.entries(thresholds)) {
        const actual = metrics[id];
        if (actual == null) {
            failures.push(`${id}: missing Lighthouse metric`);
            continue;
        }
        const maxMetric =
            id === 'largest-contentful-paint' ||
            id === 'cumulative-layout-shift' ||
            id === 'total-blocking-time' ||
            id === 'dom-size' ||
            id === 'initial-js-bytes' ||
            id === 'route-css-bytes' ||
            id === 'inline-css-bytes' ||
            id === 'third-party-requests';
        if (maxMetric && actual > threshold) failures.push(`${id}: ${actual.toFixed(3)} > ${threshold}`);
        if (!maxMetric && actual < threshold) failures.push(`${id}: ${actual} < ${threshold}`);
    }

    return { metrics, failures };
}

function printTable(rows) {
    const nameW = Math.max(...rows.map(row => row.route.name.length), 5);
    console.log('\nLighthouse route budgets:\n');
    console.log(
        `${'route'.padEnd(nameW)}  ${'perf'.padStart(4)}  ${'a11y'.padStart(4)}  ${'bp'.padStart(4)}  ${'seo'.padStart(4)}  ${'lcp'.padStart(7)}  ${'cls'.padStart(6)}  ${'tbt'.padStart(7)}  status`
    );
    console.log('-'.repeat(nameW + 57));
    rows.forEach(row => {
        const m = row.metrics;
        const status = row.failures.length ? 'FAIL' : 'ok';
        console.log(
            `${row.route.name.padEnd(nameW)}  ${fmtScore(m.performance).padStart(4)}  ${fmtScore(m.accessibility).padStart(4)}  ${fmtScore(m['best-practices']).padStart(4)}  ${fmtScore(m.seo).padStart(4)}  ${fmtMs(m['largest-contentful-paint']).padStart(7)}  ${fmtCls(m['cumulative-layout-shift']).padStart(6)}  ${fmtMs(m['total-blocking-time']).padStart(7)}  ${status}`
        );
        console.log(
            `  ${row.route.name} resources: JS ${fmtBytes(m['initial-js-bytes'])}, CSS ${fmtBytes(m['route-css-bytes'])} transferred + ${fmtBytes(m['inline-css-bytes'])} inline (uncompressed), DOM ${m['dom-size'] == null ? '-' : Math.round(m['dom-size'])}, 3P ${m['third-party-requests'] == null ? '-' : m['third-party-requests']}`
        );
    });
    console.log('');
}

async function main() {
    const args = parseArgs(process.argv);
    const budget = loadBudget(args.budgetPath);
    const tempDir = args.outputDir || fs.mkdtempSync(path.join(os.tmpdir(), 'f1stories-lighthouse-'));
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1stories-lighthouse-profile-'));
    fs.mkdirSync(tempDir, { recursive: true });

    let server;
    let chrome;
    try {
        const started = await startServer(args.root);
        server = started.server;
        console.log(`Serving ${path.relative(REPO_ROOT, args.root)} at ${started.origin}`);
        chrome = await launchAuditChrome(userDataDir);
        await seedAuditConsent(chrome, started.origin);

        const rows = [];
        const runs = budget.runs || 3;
        for (const configured of budget.routes) {
            const route =
                configured.path === LATEST_ARTICLE ? { ...configured, path: latestArticlePath(args.root) } : configured;
            const perRun = [];
            for (let run = 1; run <= runs; run++) {
                await clearServiceWorkers(chrome, started.origin);
                perRun.push(
                    routeMetrics(await runLighthouse(route, started.origin, budget, tempDir, chrome.port, run))
                );
            }
            const metrics = medianMetrics(perRun);
            metrics['inline-css-bytes'] = inlineCssBytes(
                fs.readFileSync(resolveRequest(args.root, route.path), 'utf8')
            );
            rows.push({ route, metrics, ...evaluateRoute(route, metrics) });
        }

        printTable(rows);
        const failures = rows.flatMap(row => row.failures.map(message => `${row.route.name}: ${message}`));
        if (failures.length) {
            console.error('Lighthouse budget failures:');
            failures.forEach(failure => console.error(`  - ${failure}`));
            process.exitCode = 1;
        } else {
            console.log('All Lighthouse budgets passed.');
        }
    } finally {
        await closeChrome(chrome);
        if (server) await new Promise(resolve => server.close(resolve));
        fs.rmSync(userDataDir, { recursive: true, force: true });
        if (!args.keepJson && !args.outputDir) {
            fs.rmSync(tempDir, { recursive: true, force: true });
        } else {
            console.log(`Lighthouse JSON written to ${path.relative(REPO_ROOT, tempDir)}`);
        }
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename)
    main().catch(error => {
        console.error(error.message || error);
        if (error.stderr) console.error(error.stderr.trim());
        process.exit(1);
    });
