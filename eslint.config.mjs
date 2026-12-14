import js from '@eslint/js';
import globals from 'globals';

const browserTests = [
    'tools/author/__tests__/*.mjs',
    'tools/build/__tests__/newsletter-browser.test.mjs',
    'tools/deploy/smoke.mjs',
    'tools/intelligence/dashboard-browser.mjs',
    'tools/qa/*.{cjs,mjs}',
    'tools/race-desk/*browser.mjs',
    'tools/race-desk/browser-smoke.mjs',
    'site/standings/core/__tests__/*.mjs',
];

export default [
    { ignores: ['.build/**', 'dist/**', 'content/**', 'site/**/*.{min,legacy,generated}.js'] },
    {
        files: ['site/**/*.{js,cjs,mjs}', 'tools/**/*.{js,cjs,mjs}', 'eslint.config.mjs'],
        rules: {
            'constructor-super': 'error',
            'for-direction': 'error',
            'getter-return': 'error',
            'no-async-promise-executor': 'error',
            'no-cond-assign': 'error',
            'no-const-assign': 'error',
            'no-constant-binary-expression': 'error',
            'no-dupe-args': 'error',
            'no-dupe-else-if': 'error',
            'no-dupe-keys': 'error',
            'no-duplicate-case': 'error',
            'no-empty': ['error', { allowEmptyCatch: true }],
            'no-fallthrough': 'error',
            'no-import-assign': 'error',
            'no-invalid-regexp': 'error',
            'no-obj-calls': 'error',
            'no-redeclare': 'error',
            'no-undef': 'error',
            'no-unreachable': 'error',
            'no-unsafe-optional-chaining': 'error',
            'use-isnan': 'error',
            'valid-typeof': 'error',
        },
    },
    {
        files: [
            'tools/ci/*.mjs',
            'tools/deploy/{race-calendar,race-window*,standings-schedule*}.mjs',
            'eslint.config.mjs',
        ],
        rules: js.configs.recommended.rules,
    },
    {
        files: ['tools/**/*.{js,cjs,mjs}', 'site/**/*.cjs', 'site/**/*.mjs', 'site/standings/debrief-cache.js'],
        languageOptions: { globals: globals.node },
    },
    {
        files: ['tools/**/*.js', 'site/standings/debrief-cache.js'],
        languageOptions: { sourceType: 'commonjs' },
    },
    {
        files: ['site/**/*.js', 'tools/build/newsletter-preview/ui/client.js', ...browserTests],
        ignores: ['site/standings/debrief-cache.js'],
        languageOptions: { globals: globals.browser },
    },
    // Some browser modules also export helpers for the Node build.
    {
        files: ['site/blog-module/**/*.js', 'site/scripts/author/*.js'],
        languageOptions: { globals: globals.commonjs },
    },
    // Injected by the bundler or loaded by the page before the entry script.
    {
        files: ['site/blog-module/blog-index.js'],
        languageOptions: { globals: { SEARCH_DESTINATIONS_URL: 'readonly' } },
    },
    { files: ['site/dashboard/dashboard.js'], languageOptions: { globals: { F1SSnapshot: 'readonly' } } },
    { files: ['site/scripts/author/generate-page.js'], languageOptions: { globals: { JSZip: 'readonly' } } },
    {
        files: ['site/scripts/author/{article-preview,preview-environment}.js'],
        languageOptions: {
            globals: {
                PREVIEW_IFRAME_WHITELIST: 'readonly',
                PREVIEW_MEDIA: 'readonly',
                PREVIEW_SYMBOLS: 'readonly',
                PREVIEW_TEMPLATE: 'readonly',
            },
        },
    },
    { files: ['site/scripts/perf/error-beacon.js'], languageOptions: { globals: { gtag: 'readonly' } } },
    {
        files: ['site/scripts/perf/web-vitals-beacon.js'],
        languageOptions: { globals: { RUM_COLLECTOR_URL: 'readonly' } },
    },
    { files: ['tools/qa/rum-performance.mjs'], languageOptions: { globals: { rumPerf: 'readonly' } } },
    { files: ['tools/qa/web-vitals-browser.mjs'], languageOptions: { globals: { setConsent: 'readonly' } } },
];
