#!/usr/bin/env node
// pages-source-guard.mjs - enforce the GitHub Pages public boundary.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');

const DEPLOY_WORKFLOW = '.github/workflows/deploy-pages.yml';
const ARTICLE_PUBLISH_WORKFLOW = '.github/workflows/auto-publish-author-pr.yml';
const MAINTENANCE_WORKFLOW = '.github/workflows/publish-blog.yml';
const BUILD_PAGES_ACTION = '.github/actions/build-pages/action.yml';
const PUBLIC_ARTIFACT_SCRIPT = 'tools/build/public-artifact.mjs';
const PUBLIC_VALIDATOR_SCRIPT = 'tools/build/validate-public-artifact.mjs';
const PACKAGE_JSON = 'package.json';
const AUTHOR_TOOL_FILES = ['generate.html', 'housekeeping.html'];

const errors = [];

function readText(relPath) {
    const abs = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(abs)) {
        errors.push(`${relPath}: missing`);
        return '';
    }
    return fs.readFileSync(abs, 'utf8');
}

function hasPattern(text, pattern) {
    return pattern.test(text);
}

function assertPattern(relPath, text, pattern, message) {
    if (!hasPattern(text, pattern)) errors.push(`${relPath}: ${message}`);
}

function assertNoPattern(relPath, text, pattern, message) {
    if (hasPattern(text, pattern)) errors.push(`${relPath}: ${message}`);
}

function job(workflow, name) {
    return workflow.split(`\n  ${name}:\n`)[1]?.split(/\n {2}[a-z_]+:\n/)[0] || '';
}

function main() {
    const pkg = JSON.parse(readText(PACKAGE_JSON) || '{}');
    const buildPublic = (pkg.scripts && pkg.scripts['build:public']) || '';
    assertPattern(
        PACKAGE_JSON,
        buildPublic,
        /\bnode tools\/build\/pages-source-guard\.mjs\b/,
        '`build:public` must run `pages-source-guard.mjs` before building dist/'
    );

    const workflow = readText(DEPLOY_WORKFLOW);
    assertPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /uses:\s*\.\/\.github\/actions\/build-pages\b/,
        'Pages deploy must use the shared artifact preparation action'
    );
    const preparation = readText(BUILD_PAGES_ACTION);
    assertPattern(
        BUILD_PAGES_ACTION,
        preparation,
        /run:\s*npm run build:public\b/,
        'Pages preparation must build the validated public artifact'
    );
    assertPattern(
        BUILD_PAGES_ACTION,
        preparation,
        /uses:\s*actions\/upload-pages-artifact@/i,
        'Pages preparation must upload an Actions Pages artifact'
    );
    assertPattern(BUILD_PAGES_ACTION, preparation, /\bpath:\s*dist\b/, 'Pages artifact upload path must be dist');
    assertPattern(
        BUILD_PAGES_ACTION,
        preparation,
        /run:\s*npm run quality:static\b/,
        'Pages preparation must run the static source guard'
    );
    assertPattern(
        BUILD_PAGES_ACTION,
        preparation,
        /run:\s*npm run audit:runtime\b/,
        'Pages preparation must audit runtime dependencies'
    );
    assertPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /uses:\s*actions\/deploy-pages@/i,
        'Pages deploy must use actions/deploy-pages'
    );
    assertPattern(DEPLOY_WORKFLOW, workflow, /\bpages:\s*write\b/, 'Pages deploy must declare pages: write permission');
    assertPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /\bid-token:\s*write\b/,
        'Pages deploy must declare id-token: write permission'
    );
    assertPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /\bworkflow_call:\s*$/m,
        'Pages deploy must remain reusable by publishing workflows'
    );
    assertNoPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /\bworkflow_run:\s*$/m,
        'Pages deploy must not fan out from completed workflows'
    );
    assertNoPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /^ {2}push:\s*$/m,
        'main pushes must deploy through maintenance, not a second Pages run'
    );

    const pagesCall = /^ {4}uses: \.\/\.github\/workflows\/deploy-pages\.yml\s*$/m;
    const articleDeploy = job(readText(ARTICLE_PUBLISH_WORKFLOW), 'publish');
    assertPattern(
        ARTICLE_PUBLISH_WORKFLOW,
        articleDeploy,
        pagesCall,
        'automatic merges must call Deploy Pages in the same run'
    );
    const articleMergeCondition = "needs.merge.result == 'success' && needs.merge.outputs.merge_sha != ''";
    if (!articleDeploy.includes(`    needs: merge\n    if: \${{ ${articleMergeCondition} }}\n`)) {
        errors.push(`${ARTICLE_PUBLISH_WORKFLOW}: deployment must follow a successful merge`);
    }
    assertNoPattern(
        ARTICLE_PUBLISH_WORKFLOW,
        articleDeploy,
        /\bcontents:\s*write\b/,
        'the Pages caller must use read-only repository access'
    );

    const maintenanceWorkflow = readText(MAINTENANCE_WORKFLOW);
    const maintenanceDeploy = job(maintenanceWorkflow, 'deploy');
    const publishData = job(maintenanceWorkflow, 'publish_data');
    assertPattern(
        MAINTENANCE_WORKFLOW,
        maintenanceWorkflow,
        /^ {2}push:\s*\n\s+branches:\s*\[main\]/m,
        'maintenance must own main pushes'
    );
    assertPattern(
        MAINTENANCE_WORKFLOW,
        maintenanceDeploy,
        pagesCall,
        'maintenance must call Deploy Pages in the same run'
    );
    assertPattern(
        MAINTENANCE_WORKFLOW,
        maintenanceDeploy,
        /^ {4}needs: \[changes, publish_data\]$/m,
        'deployment must use push routing and snapshot publication'
    );
    assertPattern(
        MAINTENANCE_WORKFLOW,
        publishData,
        /^ {4}needs: refresh_standings_data$/m,
        'standings publication must use the refresh patch'
    );
    assertNoPattern(
        MAINTENANCE_WORKFLOW,
        maintenanceWorkflow,
        /^ {2}publish_blog:/m,
        'blog artifacts must only be generated for deployment'
    );
    const contentsWrite = /^\s*contents:\s*write\b/gm;
    if ([...maintenanceWorkflow.matchAll(contentsWrite)].length !== 1 || !contentsWrite.test(publishData)) {
        errors.push(`${MAINTENANCE_WORKFLOW}: only publish_data may have contents: write`);
    }
    // Latest main always deploys: only Deploy Pages builds artifacts, from main as it is then, in one queued group.
    assertNoPattern(
        MAINTENANCE_WORKFLOW,
        maintenanceWorkflow,
        /uses:\s*\.\/\.github\/actions\/build-pages\b/,
        'maintenance must not hand Deploy Pages a prebuilt artifact'
    );
    assertPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /uses:\s*\.\/\.github\/actions\/build-pages\b/,
        'Pages deploy must build its own artifact'
    );
    assertPattern(
        DEPLOY_WORKFLOW,
        job(workflow, 'build'),
        /fetch-depth: 0\n\s+filter: blob:none/,
        'Pages builds need full publication history'
    );
    assertNoPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /\bcontents:\s*write\b/,
        'Pages jobs must use read-only repository access'
    );
    assertPattern(
        DEPLOY_WORKFLOW,
        workflow,
        /^concurrency:\s*\n\s+group:\s*pages\s*\n\s+cancel-in-progress:\s*false\s*\n\s+queue:\s*max\s*$/m,
        'Pages runs must queue without replacing pending deployments'
    );

    const publicArtifact = readText(PUBLIC_ARTIFACT_SCRIPT);
    for (const file of AUTHOR_TOOL_FILES) {
        assertPattern(
            PUBLIC_ARTIFACT_SCRIPT,
            publicArtifact,
            new RegExp(`['"]${file.replace('.', '\\.')}['"]`),
            `${file} must be copied into dist/`
        );
    }

    const validator = readText(PUBLIC_VALIDATOR_SCRIPT);
    for (const file of AUTHOR_TOOL_FILES) {
        assertPattern(
            PUBLIC_VALIDATOR_SCRIPT,
            validator,
            new RegExp(`['"]${file.replace('.', '\\.')}['"]`),
            `${file} must be explicitly required in dist/`
        );
    }

    for (const file of AUTHOR_TOOL_FILES) {
        const repoFile = `site/${file}`;
        const html = readText(repoFile);
        assertNoPattern(
            repoFile,
            html,
            /cdn\.jsdelivr\.net\/npm\/jszip/i,
            'author tools must not load JSZip from jsDelivr while handling GitHub tokens'
        );
        assertNoPattern(
            repoFile,
            html,
            /writeStorage\(\s*localStorage\s*,\s*TOKEN_KEY/i,
            'author tools must not persist GitHub tokens to localStorage'
        );
        assertNoPattern(
            repoFile,
            html,
            /localStorage\.setItem\(\s*TOKEN_KEY/i,
            'author tools must not persist GitHub tokens to localStorage'
        );
        assertNoPattern(
            repoFile,
            html,
            /\/git\/refs\/heads\/main/i,
            'author tools must not patch main directly; use branch + PR publishing'
        );
    }

    if (errors.length) {
        console.error('Pages source guard failed:');
        errors.forEach(error => console.error(`- ${error}`));
        process.exit(1);
    }

    console.log('Pages source guard passed: GitHub Pages deploys the validated dist/ artifact with author tools.');
}

main();
