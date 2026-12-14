import { toolNote } from './hub-presentation.mjs';
import { renderGatewaySection, applyGatewayTargets } from './gateway-render.mjs';
import { renderResultsSection } from './results-render.mjs';
import { renderTimelineSection } from './timeline-render.mjs';
import { renderPaceSection } from './pace-render.mjs';
import taxonomy from '../../site/blog-module/taxonomy.js';
import dates from '../blog/article-dates.js';

const escape = value =>
    String(value ?? '').replace(
        /[&<>"']/g,
        char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
    );
const safeUrl = value => {
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? value : null;
    } catch {
        return null;
    }
};
const kinds = {
    fp1: 'Ελεύθερες δοκιμές 1',
    fp2: 'Ελεύθερες δοκιμές 2',
    fp3: 'Ελεύθερες δοκιμές 3',
    qualifying: 'Κατατακτήριες',
    'sprint-qualifying': 'Κατατακτήριες Sprint',
    sprint: 'Sprint',
    race: 'Αγώνας',
};
const clock = value =>
    value
        ? `${escape(value.date)} · ${escape(value.time)}<small>${escape(value.zone)} · ${escape(value.offset)}</small>`
        : 'Μη διαθέσιμο';
const sessionNote = result =>
    result?.status === 'available'
        ? 'Καταγεγραμμένη κατάταξη Jolpica στον πίνακα αποτελεσμάτων παρακάτω.'
        : ({
              'provider-empty': 'Η καταγεγραμμένη απόκριση της πηγής δεν περιέχει αποτελέσματα.',
              'unmapped-race': 'Δεν υπάρχει αντιστοίχιση αποτελεσμάτων για αυτό το Grand Prix.',
              'uncaptured-session': 'Δεν υπάρχει καταγεγραμμένη απόκριση για αυτή την περίοδο.',
          }[result?.reason] ?? 'Δεδομένα περιόδου: μη συνδεδεμένα σε αυτή τη σελίδα.');
const sessionRow = (session, results) =>
    `<tr><th scope="row">${escape(kinds[session.kind] ?? session.kind)}<small>${sessionNote(results?.classifications?.[session.kind])}</small></th><td>${session.startUtc && session.utcTime ? `<time datetime="${escape(session.startUtc)}">${clock(session.utcTime)}</time>` : 'Μη διαθέσιμο'}</td><td>${clock(session.venueTime)}</td><td>${clock(session.athensTime)}</td></tr>`;
const toolRow = tool => {
    const url = safeUrl(tool.url);
    return `<li><div><h3>${url ? `<a href="${escape(url)}">${escape(tool.label)} <span aria-hidden="true">↗</span></a>` : escape(tool.label)}</h3><p>${url ? escape(toolNote(tool)) : 'Σύνδεσμος μη διαθέσιμος.'}</p></div></li>`;
};
const sourceRow = source => {
    const url = safeUrl(source.url);
    const label = source.path.startsWith('data/weekends/')
        ? 'Πρόγραμμα στο TYRES'
        : source.repository === 'georgiosbalatzis/Tyres'
          ? 'Εγγραφή αγώνα στο TYRES'
          : source.path.startsWith('standings/rounds/')
            ? 'Στιγμιότυπο THE GRID'
            : source.path === 'docs/race-desk-r06-openf1-identity.md'
              ? 'Τεκμηρίωση ταυτότητας OpenF1'
              : 'Εγγραφή πηγής';
    return `<li><div>${url ? `<a href="${escape(url)}">${label}</a>` : '<span>Σύνδεσμος πηγής μη διαθέσιμος.</span>'}<span>Έλεγχος πηγής: <time datetime="${escape(source.reviewedAt)}">${escape(source.reviewedAt.slice(0, 10))}</time></span><details><summary>Στοιχεία τεκμηρίου</summary><span>${escape(source.id)}</span><span>Αναθεώρηση: ${escape(source.revision)}</span><span>${escape(source.path)}</span></details></div></li>`;
};

/** Render a static editorial GP page; includes are expanded by the build. */
export function renderHub(model, { origin = 'https://f1-stories.gr' } = {}) {
    const base = safeUrl(origin);
    if (!base || !/^\/[a-z0-9/-]+\/$/.test(model.path)) throw new TypeError('Invalid hub origin or path');
    if (!Array.isArray(model.stories)) throw new TypeError('Invalid stories');
    // Sections are numbered in page order; 01 is the schedule and results (when present) render their own 02.
    let section = model.results ? 2 : 1;
    const next = () => String(++section).padStart(2, '0');
    for (const story of model.stories) {
        try {
            const url = new URL(story.url);
            const path = `/blog-module/blog-entries/${encodeURIComponent(story.articleId)}/article.html`;
            if (
                typeof story.articleId !== 'string' ||
                !/^[\p{L}\p{N}-]+$/u.test(story.articleId) ||
                typeof story.url !== 'string' ||
                url.protocol !== 'https:' ||
                url.origin !== new URL(base).origin ||
                url.username ||
                url.password ||
                url.pathname !== path ||
                !story.url.endsWith(path) ||
                url.search ||
                url.hash ||
                typeof story.title !== 'string' ||
                !story.title.trim() ||
                typeof story.date !== 'string' ||
                !dates.isCalendarDay(story.date)
            )
                throw new Error();
        } catch {
            throw new TypeError('Invalid story');
        }
    }
    const canonical = new URL(model.path, base).href;
    const name = model.displayName ?? model.eventName;
    const title = `${name} ${model.season} | F1 Stories`;
    const description = model.scheduleEvidence
        ? `Καταγεγραμμένο πρόγραμμα Formula 1, ζώνες ώρας και σύνδεσμοι εργαλείων για το ${name} ${model.season}.`
        : `Μη επιβεβαιωμένο πρόγραμμα, ζώνες ώρας και σύνδεσμοι εργαλείων για το ${name} ${model.season}.`;
    const evidence = model.scheduleEvidence;
    const officialUrl = safeUrl(evidence?.url);
    const officialLink = officialUrl
        ? `<a href="${escape(officialUrl)}">Formula 1 / Επίσημη σελίδα αγώνα</a>`
        : 'Επίσημη πηγή μη διαθέσιμη';
    const officialDate = evidence?.observedAt
        ? `<time datetime="${escape(evidence.observedAt)}">${escape(evidence.observedAt.slice(0, 10))} UTC</time>`
        : 'Μη διαθέσιμη';
    const attribution = evidence
        ? `Πρόγραμμα και ονομασία από ${officialLink} · ανάγνωση πηγής: ${officialDate}.`
        : 'Δεν υπάρχει επιβεβαιωμένη επίσημη πηγή σε αυτή την προβολή.';
    const officialDetails = evidence
        ? `<details><summary>Στοιχεία επίσημου τεκμηρίου</summary><span>Τίτλος: ${escape(evidence.title)}</span><span>SHA-256: ${escape(evidence.sha256)} · ${escape(evidence.bytes)} bytes</span><span>Αναφορές ταυτότητας: ${escape(evidence.titleReference)} · ${escape(evidence.meetingReference)} · ${escape(evidence.circuitReference)}</span><span>Απόκλιση ώρας πηγής: UTC${escape(evidence.gmtOffset)}</span>${(evidence.sessions ?? []).map(session => `<span>${escape(session.kind)}: ${escape(session.nameReference)} · ${escape(session.startReference)}</span>`).join('')}</details>`
        : '';
    const local = model.localIdentity;
    const localDetails = local
        ? `<details><summary>Ονομασίες στο τοπικό μητρώο</summary><span>Αγώνας: ${escape(local.eventName)}</span><span>Ονομασία προβολής: ${escape(local.displayName)}</span><span>Πίστα: ${escape(local.venue?.name)}</span><span>Ζώνη: ${escape(local.venue?.timeZone)}</span></details>`
        : '';
    const sessions = model.sessions.length
        ? model.sessions.map(session => sessionRow(session, model.results)).join('\n')
        : '<tr><td colspan="4">Δεν υπάρχουν καταγεγραμμένες περίοδοι διαθέσιμες σε αυτή τη σελίδα.</td></tr>';
    const gateway = model.gateway ? renderGatewaySection(model.gateway) : '';
    const html = `<!doctype html>
<html lang="el">
<head>
  <!-- @include partials/head-meta.html -->
  <title>${escape(title)}</title>
  <meta name="description" content="${escape(description)}">
  <link rel="canonical" href="${escape(canonical)}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${escape(title)}">
  <meta property="og:description" content="${escape(description)}">
  <meta property="og:url" content="${escape(canonical)}">
  <meta property="og:image" content="${escape(new URL('/images/brand/f1s-og-default.jpg', base).href)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="600">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/styles/home-fonts.css">
  <link rel="stylesheet" href="/styles/vendor/bootstrap.slim.css">
  <link rel="stylesheet" href="/styles/shared-nav.css">
  <link rel="stylesheet" href="/styles/editorial.css">
  <link rel="stylesheet" href="/styles/race-desk.css">
  <script src="/scripts/theme-init.js"></script>
</head>
<body class="editorial-page race-desk-page">
  <a class="race-desk-skip" href="#main">Μετάβαση στο περιεχόμενο</a>
  <!-- @include partials/nav.html -->
  <main id="main" class="race-desk-main">
    <div class="race-desk-wrap">
      <header class="race-desk-hero">
        <div class="race-desk-edition"><span>F1 STORIES / RACE DESK</span><span>SEASON ${escape(model.season)}</span></div>
        <p class="race-desk-kicker">Ο ΦΑΚΕΛΟΣ ΤΟΥ GRAND PRIX</p>
        <p class="race-desk-attribution">${attribution}</p>
        <h1>${escape(name)} <span>${escape(model.season)}</span><b aria-hidden="true">.</b></h1>
        <div class="race-desk-hero-foot"><p>${escape(model.venue.name)}</p><p>Ζώνη ώρας τοπικού μητρώου <strong>${escape(model.venue.timeZone)}</strong></p></div>
      </header>${gateway}
      <section class="race-desk-section" aria-labelledby="schedule-title">
        <div class="race-desk-section-head"><div><p class="race-desk-kicker">01 / ΠΡΟΓΡΑΜΜΑ</p><h2 id="schedule-title">Οι περίοδοι</h2></div><p>Προγραμματισμένες ώρες έναρξης από τα διαθέσιμα καταγεγραμμένα στοιχεία. Η λίστα μπορεί να είναι ελλιπής. Η ζώνη IANA της πίστας προέρχεται από το τοπικό μητρώο· ελέγχθηκε μόνο η συμφωνία της απόκλισης ώρας με την επίσημη πηγή. Η ώρα Ελλάδας εμφανίζεται στη ζώνη Europe/Athens.</p></div>
        <p id="schedule-scroll-hint" class="race-desk-scroll-hint">Κύλησε οριζόντια για όλες τις ώρες · με πληκτρολόγιο, χρησιμοποίησε τα βέλη.</p>
        <div class="race-desk-table-wrap" role="region" tabindex="0" aria-label="Πίνακας προγράμματος" aria-describedby="schedule-scroll-hint"><table><caption>Καταγεγραμμένες προγραμματισμένες ενάρξεις σε UTC, τοπική ώρα και ώρα Ελλάδας</caption><thead><tr><th scope="col">Περίοδος</th><th scope="col">UTC</th><th scope="col">Τοπική ώρα</th><th scope="col">Ώρα Ελλάδας</th></tr></thead><tbody>${sessions}</tbody></table></div>
      </section>
      ${model.results ? renderResultsSection(model.results) : ''}
      ${renderTimelineSection(model.timeline, { number: next() })}
      ${renderPaceSection(model.pace, { number: next() })}
      <section class="race-desk-section" aria-labelledby="tools-title">
        <div class="race-desk-section-head"><div><p class="race-desk-kicker">${next()} / ΕΡΓΑΛΕΙΑ</p><h2 id="tools-title">Συνέχισε την εξερεύνηση</h2></div><p>Οι σύνδεσμοι ανοίγουν τα εργαλεία. Η επιλογή αγώνα και η διαθεσιμότητα δεδομένων εξαρτώνται από το καθένα.</p></div>
        <ul class="race-desk-tools">${model.tools.map(toolRow).join('\n')}</ul>
      </section>
      <section class="race-desk-section race-desk-related" aria-labelledby="related-title"><div class="race-desk-section-head"><div><p class="race-desk-kicker">${next()} / ΙΣΤΟΡΙΕΣ</p><h2 id="related-title">Σχετικά άρθρα</h2></div><p>${model.stories.length ? 'Επιμελημένη επιλογή δημοσιευμένων άρθρων του F1 Stories για αυτό το Grand Prix. Ο σύνδεσμος δεν επαληθεύει κάθε ισχυρισμό του άρθρου.' : 'Δεν έχουν καταγραφεί ακόμη επιμελημένοι σύνδεσμοι άρθρων για αυτό το Grand Prix.'}</p></div>${model.stories.length ? `<ol class="race-desk-stories" role="list">${model.stories.map(story => `<li><h3><a href="${escape(story.url)}">${escape(story.title)}</a></h3><time datetime="${escape(story.date)}">${escape(taxonomy.formatDate(story.date, 'long'))}</time></li>`).join('\n')}</ol>` : ''}</section>
      <section class="race-desk-section" aria-labelledby="sources-title"><div class="race-desk-section-head"><div><p class="race-desk-kicker">${next()} / ΤΕΚΜΗΡΙΩΣΗ</p><h2 id="sources-title">Πηγές</h2></div><p>Η ανάγνωση της επίσημης πηγής και ο έλεγχος των τοπικών πηγών είναι διαφορετικές ημερομηνίες· καμία δεν δηλώνει πότε ενημερώθηκαν τα δεδομένα.</p></div><div class="race-desk-source-group"><h3>Επίσημη πηγή προγράμματος και ονομασίας</h3><ul class="race-desk-sources"><li><div>${officialLink}<span>Ανάγνωση πηγής: ${officialDate}</span>${officialDetails}</div></li></ul></div><div class="race-desk-source-group"><h3>Τοπικό μητρώο · αντιστοίχιση και ζώνη ώρας</h3><p>Η ζώνη IANA προέρχεται από το τοπικό μητρώο. Η επίσημη πηγή χρησιμοποιήθηκε μόνο για έλεγχο συμφωνίας της απόκλισης ώρας.</p>${localDetails}<ul class="race-desk-sources">${model.sources.length ? model.sources.map(sourceRow).join('\n') : '<li>Δεν υπάρχουν διαθέσιμες πηγές.</li>'}</ul></div></section>
    </div>
  </main>
  <!-- @include partials/cookie-banner.html -->
  <!-- @include partials/footer.html -->
  <script src="/scripts/analytics.js" defer></script>
  <script src="/scripts/cookie-consent.js" defer></script>
  <script src="/scripts/shared-nav.js" defer></script>
  <script src="/scripts/sw-cleanup.js" defer></script>
</body>
</html>`;
    return model.gateway ? applyGatewayTargets(html, model.gateway) : html;
}
