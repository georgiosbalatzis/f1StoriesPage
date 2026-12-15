(function (root, factory) {
    'use strict';
    const taxonomy = factory();
    if (typeof module === 'object' && module.exports) module.exports = taxonomy;
    else root.F1S_TAXONOMY = taxonomy;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const PUBLIC_CATEGORIES = Object.freeze([
        'News',
        'Analysis',
        'Technical',
        'History',
        'Opinion',
        'Betting',
        'Drivers',
        'Teams',
    ]);
    const aliases = Object.freeze({
        news: 'News',
        'race news': 'News',
        'f1 news': 'News',
        analysis: 'Analysis',
        'race analysis': 'Analysis',
        'race review': 'Analysis',
        head2head: 'Analysis',
        'head to head': 'Analysis',
        technical: 'Technical',
        tech: 'Technical',
        technology: 'Technical',
        'technical analysis': 'Technical',
        history: 'History',
        historical: 'History',
        'racing history': 'History',
        'f1 history': 'History',
        legend: 'History',
        legends: 'History',
        'f1 legend': 'History',
        'f1 legends': 'History',
        'racing legend': 'History',
        'racing legends': 'History',
        'le mans legends': 'History',
        'wrc legend': 'History',
        'mclaren history': 'History',
        opinion: 'Opinion',
        opinions: 'Opinion',
        editorial: 'Opinion',
        commentary: 'Opinion',
        betting: 'Betting',
        bet: 'Betting',
        betcast: 'Betting',
        'bet cast': 'Betting',
        drivers: 'Drivers',
        driver: 'Drivers',
        teams: 'Teams',
        team: 'Teams',
    });
    const legacyTeams = new Set([
        'ferrari',
        'redbull',
        'red bull',
        'mclaren',
        'mercedes',
        'audi',
        'cadillac',
        'sauber',
        'honda',
        'astonmartin',
        'aston martin',
        'lotus',
        'williams',
        'alpine',
        'haas',
        'rb',
    ]);

    // Reviewed legacy series whose source headers contain only "F1 Racing".
    // These migrations apply only without a specific category; modern categories always win.
    const LEGACY_CATEGORY_OVERRIDES = Object.freeze({
        '20260523J': 'Betting', // Betcast #264
        '20260606J': 'Betting', // Betcast #265
        '20260719J': 'Betting', // Betcast #269
        '20260822J': 'Betting', // Betcast #271
        '20260507D': 'Opinion', // Μέσα από το F1λτρο μου
        '20260526D': 'Opinion',
        '20260607D': 'Opinion',
        '20260701D': 'Opinion',
        '20260706D': 'Opinion',
        '20260726D': 'Opinion',
        '20260824D': 'Opinion',
    });

    // Display layer. Data, URLs and filters keep the canonical values above;
    // only the text a reader sees is Greek.
    const CATEGORY_LABELS = Object.freeze({
        News: 'Ειδήσεις',
        Analysis: 'Ανάλυση',
        Technical: 'Τεχνικά',
        History: 'Ιστορία',
        Opinion: 'Άποψη',
        Betting: 'Στοίχημα',
        Drivers: 'Οδηγοί',
        Teams: 'Ομάδες',
    });
    // The writers, in directory order: the one source for names, folder codes,
    // portraits, the short editorial profile and the stories /authors/ features (build,
    // archive, articles, /authors/ and the author tools all read it). Each writer's
    // accent ink lives in CSS, keyed by slug.
    const AUTHORS = Object.freeze(
        [
            {
                name: 'Themis Charvalis',
                label: 'Θέμης Χαρβάλης',
                genitive: 'Θέμη',
                slug: 'themis-charvalis',
                code: 'W',
                portrait: '/images/avatars/AS.webp',
                desk: 'Ιστορία · Οδηγοί',
                specialty: 'Ιστορικές αναδρομές και πορτρέτα οδηγών',
                bio: 'Αναζητά το ανθρώπινο κομμάτι πίσω από τα αποτελέσματα και γράφει ιστορίες που συνδέουν το τότε με το σημερινό grid.',
                column: 'Ιστορίες οδηγών και θρύλων',
                instagram: 'https://www.instagram.com/myf1stories/',
                stories: [
                    { id: '20260909W', title: 'Τζιανκάρλο Φισικέλα: ο οδηγός που άγγιξε την κορυφή' },
                    { id: '20260906W', title: 'Charles Leclerc: ο αιώνιος διάδοχος' },
                ],
            },
            {
                name: 'Giannis Poulikidis',
                label: 'Γιάννης Πουλικίδης',
                genitive: 'Γιάννη',
                slug: 'giannis-poulikidis',
                code: 'J',
                portrait: '/images/avatars/SV.webp',
                desk: 'Άποψη · Στοίχημα',
                specialty: 'Αγωνιστική άποψη και BetCast',
                bio: 'Γράφει όπως μιλάει: άμεσα, με χιούμορ και θέση. Μετατρέπει το αγωνιστικό τριήμερο σε κουβέντα που συνεχίζεται.',
                column: 'Τροφή για σκέψη',
                instagram: 'https://www.instagram.com/john_pouliks/',
                stories: [
                    { id: '20260909J' },
                    { id: '20260905J', title: 'BetCast #272: Τέρμα γκάζι ή τέρμα clipping' },
                ],
            },
            {
                name: 'Georgios Balatzis',
                label: 'Γιώργος Μπαλατζής',
                genitive: 'Γιώργου',
                slug: 'georgios-balatzis',
                code: 'G',
                portrait: '/images/avatars/FA.webp',
                desk: 'Τεχνικά · Δεδομένα',
                specialty: 'Τεχνική ανάλυση και αγωνιστικός ρυθμός',
                bio: 'Μετράει όσα δεν φαίνονται στον πίνακα αποτελεσμάτων: upgrades, ελαστικά, ρυθμό και τις αποφάσεις που κρίνουν έναν αγώνα.',
                column: 'Τεχνικό δελτίο',
                instagram: 'https://www.instagram.com/borgos_gialatzis/',
                stories: [{ id: '20260727G' }, { id: '20260724G', title: 'Aston Martin AMR26 B-Spec' }],
            },
            {
                name: 'Dimitris Keramidiotis',
                label: 'Δημήτρης Κεραμιδιώτης',
                genitive: 'Δημήτρη',
                slug: 'dimitris-keramidiotis',
                code: 'D',
                portrait: '/images/avatars/dr3R.webp',
                desk: 'Άποψη',
                specialty: 'Προσωπική ματιά στο αγωνιστικό τριήμερο',
                bio: 'Το ημερολόγιο ενός θεατή που κοιτάζει την F1 από την κερκίδα, το paddock και όλα όσα συμβαίνουν ανάμεσα στις γραμμές.',
                column: 'Μέσα από το F1λτρο μου',
                instagram: 'https://www.instagram.com/dimkeram/',
                stories: [{ id: '20260824D', title: 'Μέσα από το F1λτρο μου · 24 Αυγ' }, { id: '20260304D' }],
            },
            {
                name: 'Thanasis Batalas',
                label: 'Θανάσης Μπαταλάς',
                genitive: 'Θανάση',
                slug: 'thanasis-batalas',
                code: 'T',
                portrait: '/images/avatars/MV.webp',
                desk: 'Ιστορία · Ανάλυση',
                specialty: 'Ιστορία, πρόσωπα και ψυχολογία',
                bio: 'Συνδέει τις εποχές της Formula 1 με τις σημερινές μάχες και θυμίζει γιατί οι λεπτομέρειες μένουν περισσότερο από τα νούμερα.',
                column: 'Από το αρχείο του grid',
                instagram: 'https://www.instagram.com/thanasismpatalas/',
                stories: [
                    { id: '20260722T', title: 'Mercedes εναντίον Ferrari' },
                    { id: '20260604T', title: 'Η ψυχολογία του οδηγού' },
                ],
            },
            {
                // The house byline: every story filed without a writer's code (or with F) is
                // credited here. The data name stays 'F1 Stories Team'; readers see 'F1 Stories'.
                name: 'F1 Stories Team',
                label: 'F1 Stories',
                genitive: 'F1 Stories',
                slug: 'f1-stories',
                code: 'F',
                house: true,
                portrait: '/images/avatars/F1S.webp',
                desk: 'Χωρίς πρόσωπο',
                specialty: 'Από το αρχείο ως τις Power Units του 2026',
                bio: 'Κανείς δεν έχει δει το πρόσωπο κάτω από το κράνος. Ξεθάβει V12 και turbo από το αρχείο, εξηγεί την ενέργεια των νέων Power Units και εμφανίζεται μόνο όταν μια ιστορία δεν χωράει σε μία υπογραφή.',
                column: 'El Plan',
                stories: [
                    { id: '20260923', title: 'Το πραγματικό πρόβλημα του Baku είναι η ενέργεια' },
                    { id: '20260910', title: 'Madridring aka Jarama est. 1989' },
                ],
            },
        ].map(Object.freeze)
    );
    function findAuthor(value) {
        const key = String(value || '').trim();
        return AUTHORS.find(author => author.name === key || author.slug === key) || null;
    }
    /** A writer's static profile page (build/authors-page.js writes one per record); the directory otherwise. */
    function authorPath(author) {
        return author ? `/authors/${author.slug}/` : '/authors/';
    }
    // Every portrait ships with a 96px square for small marks (filters, the archive's author view).
    function authorThumb(author) {
        return author ? author.portrait.replace(/\.webp$/, '-96.webp') : '';
    }
    // One kind per public category: the class/data value that carries its signal colour.
    const CATEGORY_KINDS = Object.freeze({
        News: 'news',
        Analysis: 'analysis',
        Technical: 'technical',
        History: 'history',
        Opinion: 'opinion',
        Betting: 'betting',
        Drivers: 'drivers',
        Teams: 'teams',
    });
    // Fixed month tables keep build (Node ICU) and browser output identical.
    const MONTHS_SHORT = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ'];
    const MONTHS_LONG = [
        'Ιανουαρίου',
        'Φεβρουαρίου',
        'Μαρτίου',
        'Απριλίου',
        'Μαΐου',
        'Ιουνίου',
        'Ιουλίου',
        'Αυγούστου',
        'Σεπτεμβρίου',
        'Οκτωβρίου',
        'Νοεμβρίου',
        'Δεκεμβρίου',
    ];
    // Nominative capitals for the archive's month rules ("ΣΕΠΤΕΜΒΡΙΟΣ 2026").
    const MONTHS_TITLE = [
        'ΙΑΝΟΥΑΡΙΟΣ',
        'ΦΕΒΡΟΥΑΡΙΟΣ',
        'ΜΑΡΤΙΟΣ',
        'ΑΠΡΙΛΙΟΣ',
        'ΜΑΪΟΣ',
        'ΙΟΥΝΙΟΣ',
        'ΙΟΥΛΙΟΣ',
        'ΑΥΓΟΥΣΤΟΣ',
        'ΣΕΠΤΕΜΒΡΙΟΣ',
        'ΟΚΤΩΒΡΙΟΣ',
        'ΝΟΕΜΒΡΙΟΣ',
        'ΔΕΚΕΜΒΡΙΟΣ',
    ];

    function categoryLabel(value) {
        return Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, value)
            ? CATEGORY_LABELS[value]
            : String(value || '');
    }

    function categoryKind(value) {
        return Object.prototype.hasOwnProperty.call(CATEGORY_KINDS, value) ? CATEGORY_KINDS[value] : 'journal';
    }

    // The static section pages build/discovery.js writes (one per public category with stories).
    const SECTION_ROOT = '/blog-module/blog/section/';
    /** A public category's section page; '' for anything else, so a caller never links a guess. */
    function sectionPath(value) {
        return Object.prototype.hasOwnProperty.call(CATEGORY_KINDS, value)
            ? `${SECTION_ROOT}${CATEGORY_KINDS[value]}/`
            : '';
    }

    // Greek capitals drop the tonos but keep the dialytika: "Ειδήσεις" → "ΕΙΔΗΣΕΙΣ", "Μαΐ" → "ΜΑΪ".
    function greekUpper(value) {
        return String(value || '')
            .normalize('NFD')
            .replace(/́/g, '')
            .toUpperCase()
            .normalize('NFC');
    }

    /** "2026-09-20" → { day: "20", month: "ΣΕΠ", monthTitle: "ΣΕΠΤΕΜΒΡΙΟΣ 2026", key: "2026-09" }. */
    function ledgerDate(value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
        if (!match) return null;
        const month = Number(match[2]) - 1;
        return {
            day: String(Number(match[3])),
            month: greekUpper(MONTHS_SHORT[month]),
            year: match[1],
            monthTitle: `${MONTHS_TITLE[month]} ${match[1]}`,
            key: `${match[1]}-${match[2]}`,
        };
    }

    function authorLabel(name) {
        const author = findAuthor(name);
        return author ? author.label : String(name || '').trim();
    }

    /** "2026-09-20" → "20 Σεπ 2026" (short) or "20 Σεπτεμβρίου 2026" (long). */
    function formatDate(value, style) {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
        if (!match) return String(value || '');
        const months = style === 'long' ? MONTHS_LONG : MONTHS_SHORT;
        return `${Number(match[3])} ${months[Number(match[2]) - 1]} ${match[1]}`;
    }

    /** Accepts 4, "4", "4 min" or "4 λεπ" and returns "4 λεπτά" (or "1 λεπτό"). */
    function formatReadingTime(value) {
        const minutes = parseInt(String(value || '').replace(/[^\d]/g, ''), 10);
        if (!minutes) return '';
        return minutes === 1 ? '1 λεπτό' : `${minutes} λεπτά`;
    }

    // Every "<name>-card.webp" (400w) ships with "<name>-mobile.webp" (800w) and
    // "<name>.webp" (1600w); the public artifact copies them together. Leads may
    // ask for the 1600w original; grid cards stop at 800w to keep bytes sane.
    const CARD_SIZES = Object.freeze({
        archiveLead: '(min-width: 1200px) 780px, (min-width: 768px) 55vw, 100vw',
        // Secondary front stories: a 96px square on phones, the margin column above.
        archiveSecond: '(max-width: 767px) 96px, (min-width: 1200px) 480px, 38vw',
        // Occasional pictures inside the archive ledger.
        archiveLedger: '(max-width: 767px) 100vw, 320px',
        // Homepage journal: the lead spans two thirds of the page, side stories a third
        // (a 112px square beside the text on phones, two across on tablets).
        homeLead: '(min-width: 1200px) 900px, (min-width: 992px) 62vw, 100vw',
        homeSecondary: '(max-width: 767px) 240px, (max-width: 991px) 50vw, 440px',
        related: '(max-width: 767px) 40vw, 390px',
        // Edition Index: the week's lead beside its text, a section's lead over its column, and the 120px row thumbnails.
        editionWeek: '(min-width: 1200px) 440px, (min-width: 768px) 50vw, 100vw',
        editionSection: '(min-width: 1200px) 800px, (min-width: 992px) 58vw, 100vw',
        editionThumb: '(max-width: 767px) 96px, 120px',
    });
    // The Journal front and archive ledger, shared by the build and the browser.
    // A ledger page shows `page` rows; every `pictureEvery` rows, starting at
    // `pictureAt`, one row carries a photograph so the long list keeps a rhythm.
    const JOURNAL_LAYOUT = Object.freeze({
        secondary: 3,
        recent: 4,
        deepReads: 2,
        page: 24,
        pictureAt: 5,
        pictureEvery: 8,
    });
    function isLedgerPicture(index) {
        return (
            index >= JOURNAL_LAYOUT.pictureAt && (index - JOURNAL_LAYOUT.pictureAt) % JOURNAL_LAYOUT.pictureEvery === 0
        );
    }
    function cardImageSrcset(url, includeFull, dimensions) {
        const match = /^(.*)-card\.webp$/.exec(String(url || ''));
        if (!match || !dimensions) return '';
        const candidates = [`${match[1]}-card.webp`, `${match[1]}-mobile.webp`].concat(
            includeFull ? [`${match[1]}.webp`] : []
        );
        let lastWidth = 0;
        return candidates
            .filter(candidate => {
                const width = dimensions[candidate];
                if (!Number.isInteger(width) || width <= lastWidth) return false;
                lastWidth = width;
                return true;
            })
            .map(candidate => `${candidate} ${dimensions[candidate]}w`)
            .join(', ');
    }

    // The Edition Index (archive discovery): layout and calendar rules shared by the build (static section and
    // month pages) and the browser (legacy ?category= / ?author= / ?q= views).
    // `page` stories per list page, after the `front` stories a section's first page leads with.
    const EDITION_LAYOUT = Object.freeze({ page: 30, front: 4, weekMax: 16, yearAgoDays: 15, yearAgoMax: 4 });
    // A story is NEW for this many calendar days, the publication day included.
    const NEW_DAYS = 7;
    const MONTHS_NOMINATIVE = [
        'Ιανουάριος',
        'Φεβρουάριος',
        'Μάρτιος',
        'Απρίλιος',
        'Μάιος',
        'Ιούνιος',
        'Ιούλιος',
        'Αύγουστος',
        'Σεπτέμβριος',
        'Οκτώβριος',
        'Νοέμβριος',
        'Δεκέμβριος',
    ];

    /** Publication days are folder-name dates ("2026-09-20"): a real calendar day or nothing. */
    function isDay(value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
        if (!match) return false;
        const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
        return (
            date.getUTCFullYear() === Number(match[1]) &&
            date.getUTCMonth() === Number(match[2]) - 1 &&
            date.getUTCDate() === Number(match[3])
        );
    }
    function addDays(day, count) {
        const date = new Date(`${day}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + count);
        return date.toISOString().slice(0, 10);
    }
    /** Today's calendar day in the publishing time zone (the folder dates are Athens dates). */
    function athensDay(now) {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Europe/Athens',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(now || new Date());
    }
    /** NEW: a real publication day within the last NEW_DAYS days of `today`; never a missing or future date. */
    function isNewStory(date, today) {
        const day = String(date || '').slice(0, 10);
        return isDay(day) && isDay(today) && day <= today && day >= addDays(today, 1 - NEW_DAYS);
    }
    /** The last day a story published on `date` still counts as NEW. */
    function newUntil(date) {
        return addDays(String(date).slice(0, 10), NEW_DAYS - 1);
    }
    /** "2026-10" → "Οκτώβριος 2026"; "ΟΚΤ" for the short capital form. */
    function monthName(key) {
        return `${MONTHS_NOMINATIVE[Number(String(key).slice(5, 7)) - 1]} ${String(key).slice(0, 4)}`;
    }
    function monthShort(key) {
        return greekUpper(MONTHS_SHORT[Number(String(key).slice(5, 7)) - 1]);
    }
    function plural(count, one, many) {
        return `${count} ${count === 1 ? one : many}`;
    }
    /** Page numbers and gaps for a pager: every page up to 9, otherwise the ends and the neighbours of `current`. */
    function pageItems(current, total) {
        if (total <= 9) return Array.from({ length: total }, (_, index) => index + 1);
        const items = [1];
        const left = Math.max(2, current - 1);
        const right = Math.min(total - 1, current + 1);
        if (left > 2) items.push('…');
        for (let page = left; page <= right; page += 1) items.push(page);
        if (right < total - 1) items.push('…');
        items.push(total);
        return items;
    }

    function comparisonKey(value) {
        return value.normalize('NFC').toLowerCase().replace(/ς/g, 'σ');
    }

    /** Split legacy delimiter artifacts without losing multiword names or Unicode text. */
    function normalizeTags(values) {
        const tags = [];
        const seen = new Set();
        function visit(value) {
            if (Array.isArray(value)) {
                value.forEach(visit);
                return;
            }
            if (typeof value !== 'string' && typeof value !== 'number') return;
            String(value)
                .split(/[,;|\r\n]+/)
                .forEach(part => {
                    const tag = part
                        .normalize('NFC')
                        .replace(/[-_\u2010-\u2015]+/g, ' ')
                        .replace(/^\s*#+\s*/, '')
                        .replace(/\s+/g, ' ')
                        .trim();
                    const key = comparisonKey(tag);
                    if (!tag || seen.has(key)) return;
                    seen.add(key);
                    tags.push(tag);
                });
        }
        visit(values);
        return tags;
    }

    /** Public labels are canonical, case-sensitive values; aliases are input-only. */
    function isPublicCategory(value) {
        return PUBLIC_CATEGORIES.includes(value);
    }

    function normalizeCategories(values) {
        const selected = new Set(
            normalizeTags(values)
                .map(value => aliases[comparisonKey(value)])
                .filter(Boolean)
        );
        return PUBLIC_CATEGORIES.filter(category => selected.has(category));
    }

    function getPostTaxonomy(post) {
        const record = post && typeof post === 'object' ? post : {};
        const suppliedCategories = normalizeTags(record.categories);
        const modern =
            Array.isArray(record.categories) &&
            suppliedCategories.length > 0 &&
            suppliedCategories.every(isPublicCategory);
        const sourceTags = normalizeTags([record.tags, record.tag]);
        if (modern) {
            const categories = normalizeCategories(suppliedCategories);
            const category = categories.includes(record.category) ? record.category : categories[0];
            // Explicit tags are internal metadata, even when a tag resembles a category.
            const tags = Object.prototype.hasOwnProperty.call(record, 'tags') ? normalizeTags(record.tags) : sourceTags;
            return { category, categories, tags };
        }

        const legacyCategoryTags = normalizeTags([record.categories, record.category]);
        const allTags = normalizeTags([sourceTags, legacyCategoryTags]);
        let categories = normalizeCategories(allTags);
        if (legacyCategoryTags.length && legacyCategoryTags.every(value => legacyTeams.has(comparisonKey(value)))) {
            categories = normalizeCategories([categories, 'Teams']);
        }
        if (!categories.length) {
            categories = [
                Object.prototype.hasOwnProperty.call(LEGACY_CATEGORY_OVERRIDES, record.id)
                    ? LEGACY_CATEGORY_OVERRIDES[record.id]
                    : 'News',
            ];
        }
        const explicitCategory = normalizeCategories(record.category);
        const category =
            explicitCategory.length === 1 && categories.includes(explicitCategory[0])
                ? explicitCategory[0]
                : categories[0];
        const explicitTagKeys = new Set(normalizeTags(record.tags).map(comparisonKey));
        const tags = allTags.filter(
            tag => explicitTagKeys.has(comparisonKey(tag)) || !normalizeCategories(tag).includes(tag)
        );
        return { category, categories, tags };
    }

    return Object.freeze({
        PUBLIC_CATEGORIES,
        LEGACY_CATEGORY_OVERRIDES,
        normalizeTags,
        normalizeCategories,
        isPublicCategory,
        getPostTaxonomy,
        AUTHORS,
        findAuthor,
        authorPath,
        authorThumb,
        categoryLabel,
        categoryKind,
        SECTION_ROOT,
        sectionPath,
        authorLabel,
        greekUpper,
        formatDate,
        ledgerDate,
        formatReadingTime,
        cardImageSrcset,
        CARD_SIZES,
        JOURNAL_LAYOUT,
        isLedgerPicture,
        EDITION_LAYOUT,
        NEW_DAYS,
        isDay,
        addDays,
        athensDay,
        isNewStory,
        newUntil,
        monthName,
        monthShort,
        plural,
        pageItems,
    });
});
