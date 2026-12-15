const escape = value =>
    String(value).replace(
        /[&<>"']/g,
        char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
    );
const unavailable = {
    unmapped: 'Δεν υπάρχει εγκεκριμένη αντιστοίχιση πηγής για αυτόν τον αγώνα.',
    uncaptured: 'Δεν υπάρχει καταγεγραμμένη απόκριση πηγής για αυτόν τον αγώνα.',
    'rights-unresolved': 'Η δημοσίευση δεδομένων της πηγής δεν έχει εγκριθεί.',
};
const lapReasons = {
    'duration-null': 'Ο χρόνος είναι κενός',
    'duration-missing': 'Ο χρόνος λείπει',
    'duration-invalid-type': 'Μη έγκυρος τύπος χρόνου',
    'duration-nonfinite': 'Μη πεπερασμένος χρόνος',
    'duration-nonpositive': 'Μη θετικός χρόνος',
    'duration-out-of-range': 'Χρόνος εκτός αναπαραστάσιμου εύρους',
    'sector-sum-mismatch': 'Ασυμφωνία αθροίσματος τομέων',
    'opening-lap': 'Πρώτος γύρος',
    'pit-in': 'Είσοδος στα pit',
    'pit-out': 'Έξοδος από τα pit',
    'lap-conflict': 'Αντικρουόμενες καταγραφές γύρου',
    'driver-identity-missing': 'Λείπει η ταυτότητα οδηγού',
    'driver-identity-conflicting': 'Αντικρουόμενη ταυτότητα οδηγού',
    'stint-unassigned': 'Χωρίς αντιστοίχιση stint',
    'stint-overlap': 'Επικάλυψη stints',
    'stint-integrity-unresolved': 'Μη επιβεβαιωμένα όρια stint',
    'compound-unknown': 'Άγνωστη γόμα',
    'pit-out-unknown': 'Άγνωστη έξοδος από pit',
    'pit-boundary-uncertain': 'Αβέβαιο όριο pit',
    'sector-invalid': 'Μη έγκυρος τομέας',
    'lap-start-missing': 'Λείπει η αρχή γύρου',
    'lap-start-invalid': 'Μη έγκυρη αρχή γύρου',
    'lap-start-outside-session': 'Αρχή γύρου εκτός συνεδρίας',
    'neutralisation-unresolved': 'Μη επιβεβαιωμένη αντιστοίχιση εξουδετέρωσης',
    'sector-check-unavailable': 'Έλεγχος τομέων μη διαθέσιμος',
};
const coverageReasons = {
    'source-partial': 'Μερική απόκριση πηγής',
    'stints-missing': 'Λείπουν stints',
    'drivers-missing': 'Λείπουν οδηγοί',
    'pit-missing': 'Λείπουν καταγραφές pit',
    'laps-missing': 'Λείπουν καταγραφές γύρων',
    'missing-laps': 'Λείπουν γύροι',
    'unassigned-laps': 'Γύροι χωρίς αντιστοίχιση',
    'lap-conflicts': 'Αντικρουόμενοι γύροι',
    'identity-missing': 'Λείπει η ταυτότητα',
    'identity-conflicting': 'Αντικρουόμενη ταυτότητα',
    'stint-gap': 'Κενό στα stints',
    'stint-overlap': 'Επικάλυψη stints',
    'stint-invalid-interval': 'Μη έγκυρο διάστημα stint',
    'stint-unverified': 'Μη επιβεβαιωμένα όρια stint',
    'stint-bounds-unknown': 'Άγνωστα όρια stint',
    'compound-unknown': 'Άγνωστη γόμα',
    'tyre-age-unknown': 'Άγνωστη ηλικία ελαστικού',
    'sector-sum-mismatch': 'Ασυμφωνία αθροίσματος τομέων',
    'lap-start-anomaly': 'Ανωμαλία αρχής γύρου',
    'neutralisation-unresolved': 'Μη επιβεβαιωμένη αντιστοίχιση εξουδετέρωσης',
    'no-observations': 'Χωρίς παρατηρήσεις',
};
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => Number.isSafeInteger(n) && n > 0;
const nullable = (v, check) => v === null || check(v);
const textOrNull = v => v === null || typeof v === 'string';
const utc = v =>
    typeof v === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v) &&
    !Number.isNaN(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 19) === v.slice(0, 19);
const codes = (v, dictionary) =>
    Array.isArray(v) &&
    new Set(v).size === v.length &&
    v.every(code => typeof code === 'string' && Object.hasOwn(dictionary, code));
const coverage = v => ['full', 'partial', 'empty'].includes(v);
const counts = c =>
    c &&
    ['observed', 'timed', 'excluded', 'unknown', 'eligible'].every(k => nonnegative(c[k])) &&
    c.timed <= c.observed &&
    c.excluded + c.unknown + c.eligible === c.observed &&
    c.eligible === 0;
const summary = s =>
    s &&
    nonnegative(s.count) &&
    nullable(s.minMs, positive) &&
    nullable(s.medianMs, positive) &&
    (s.count === 0 ? s.minMs === null : s.minMs !== null) &&
    (s.count < 3 ? s.medianMs === null : s.medianMs !== null);
const sample = (s, c) =>
    s &&
    ['available', 'insufficient', 'empty', 'unsuitable'].includes(s.status) &&
    codes(s.reasons, coverageReasons) &&
    summary(s.summary) &&
    s.summary.count === c.eligible &&
    s.status === (c.eligible >= 3 ? 'available' : c.eligible ? 'insufficient' : c.unknown ? 'unsuitable' : 'empty');
const ranges = a =>
    Array.isArray(a) &&
    a.every((r, i) => r && positive(r.from) && positive(r.to) && r.from <= r.to && (!i || a[i - 1].to < r.from));
const ordered = (a, key) =>
    Array.isArray(a) && a.every((v, i) => v && positive(v[key]) && (!i || a[i - 1][key] < v[key]));
const stint = s =>
    positive(s.stintNumber) &&
    nullable(s.lapStart, positive) &&
    nullable(s.lapEnd, positive) &&
    (s.compound === null || ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'].includes(s.compound)) &&
    nullable(s.tyreAgeAtStart, nonnegative) &&
    ['validated', 'partial', 'unverified', 'inconsistent', 'unknown'].includes(s.integrity) &&
    coverage(s.coverage) &&
    codes(s.coverageReasons, coverageReasons) &&
    ranges(s.missingLapRanges) &&
    counts(s.counts) &&
    (s.rawSummary === null || (summary(s.rawSummary) && s.rawSummary.count <= s.counts.timed)) &&
    sample(s.sample, s.counts) &&
    Array.isArray(s.pitInLaps) &&
    s.pitInLaps.every(
        (n, i) =>
            positive(n) &&
            s.lapStart !== null &&
            s.lapEnd !== null &&
            n >= s.lapStart &&
            n <= s.lapEnd &&
            (!i || s.pitInLaps[i - 1] < n)
    );
const driver = d =>
    d.driverNumber <= 99 &&
    ['verified', 'missing', 'conflicting'].includes(d.identity) &&
    textOrNull(d.name) &&
    textOrNull(d.acronym) &&
    textOrNull(d.team) &&
    coverage(d.coverage) &&
    codes(d.coverageReasons, coverageReasons) &&
    (d.lapRange === null ||
        (d.lapRange &&
            positive(d.lapRange.first) &&
            positive(d.lapRange.last) &&
            d.lapRange.first <= d.lapRange.last)) &&
    ranges(d.missingLapRanges) &&
    counts(d.counts) &&
    sample(d.sample, d.counts) &&
    ordered(d.stints, 'stintNumber') &&
    d.stints.every(stint) &&
    ordered(d.laps, 'lapNumber') &&
    d.laps.every(
        l =>
            nullable(l.stintNumber, positive) &&
            nullable(l.durationMs, positive) &&
            ['EXCLUDED', 'UNKNOWN'].includes(l.eligibility) &&
            codes(l.reasonCodes, lapReasons)
    );
function valid(c) {
    if (!c || c.schemaVersion !== 1 || typeof c.raceId !== 'string' || !c.raceId.trim()) return false;
    if (c.status === 'unavailable') return Object.hasOwn(unavailable, c.reason);
    const a = c.attribution,
        s = c.session,
        n = c.normalization;
    return (
        c.status === 'available' &&
        c.provider === 'openf1' &&
        s &&
        s.kind === 'race' &&
        positive(s.meetingKey) &&
        positive(s.sessionKey) &&
        utc(s.windowStartUtc) &&
        utc(s.windowEndUtc) &&
        Date.parse(s.windowStartUtc) < Date.parse(s.windowEndUtc) &&
        coverage(c.coverage) &&
        codes(c.coverageReasons, coverageReasons) &&
        c.policy &&
        c.policy.id === 'r07-observed-v1' &&
        c.policy.neutralisation === 'unresolved' &&
        Array.isArray(c.sources) &&
        c.sources.length > 0 &&
        c.sources.every(
            x =>
                x &&
                ['sessions', 'pit', 'race_control', 'laps', 'stints', 'drivers'].includes(x.endpoint) &&
                utc(x.observedAt) &&
                nonnegative(x.rowCount) &&
                coverage(x.coverage)
        ) &&
        new Set(c.sources.map(x => x.endpoint)).size === c.sources.length &&
        counts(c.counts) &&
        n &&
        ['exactDuplicateRows', 'conflictingLapKeys', 'unassignedLaps', 'outOfWindowControlRows'].every(k =>
            nonnegative(n[k])
        ) &&
        ordered(c.drivers, 'driverNumber') &&
        c.drivers.every(driver) &&
        a &&
        a.name === 'OpenF1' &&
        a.url === 'https://openf1.org/' &&
        a.license === 'CC BY-NC-SA 4.0' &&
        a.licenseUrl === 'https://creativecommons.org/licenses/by-nc-sa/4.0/' &&
        Array.isArray(c.diagnostics) &&
        c.diagnostics.every(
            d =>
                d &&
                typeof d.code === 'string' &&
                nullable(d.driverNumber, positive) &&
                nullable(d.stintNumber, positive) &&
                nullable(d.lapNumber, positive) &&
                Array.isArray(d.sourceRefs) &&
                d.sourceRefs.every(r => r && typeof r.captureId === 'string' && nonnegative(r.recordIndex))
        )
    );
}
const num = n => new Intl.NumberFormat('el-GR').format(n);
const duration = n =>
    n === null
        ? 'Μη διαθέσιμος'
        : `${new Intl.NumberFormat('el-GR', { minimumFractionDigits: 3, maximumFractionDigits: 3, useGrouping: false }).format(n / 1000)} s`;
const label = d => `#${d.driverNumber}${d.identity === 'verified' && d.name ? ` ${d.name}` : ''}`;
const notes = (codes, dict) => (codes.length ? codes.map(c => dict[c]).join(' · ') : 'Χωρίς σημειώσεις');
// Every UNKNOWN lap carries neutralisation-unresolved; the section legend states it once instead of on ~1,200 rows.
const lapNotes = codes => {
    const rest = codes.filter(c => c !== 'neutralisation-unresolved');
    return rest.length ? rest.map(c => lapReasons[c]).join(' · ') : codes.length ? 'Βλ. υπόμνημα' : '—';
};
const rangeText = ranges =>
    ranges.length
        ? ranges.map(r => (r.from === r.to ? num(r.from) : `${num(r.from)}–${num(r.to)}`)).join(', ')
        : 'Κανένας';
const table = (id, caption, columns, rows) =>
    `<p id="${id}-hint" class="race-desk-scroll-hint gp-pace-hint">Κύλησε οριζόντια για όλες τις στήλες · με πληκτρολόγιο, χρησιμοποίησε τα βέλη.</p><div class="race-desk-table-wrap gp-pace-table-wrap" role="region" tabindex="0" aria-label="${escape(caption)}" aria-describedby="${id}-hint"><table><caption>${escape(caption)}</caption><thead><tr>${columns.map(c => `<th scope="col">${escape(c)}</th>`).join('')}</tr></thead>${rows}</table></div>`;
const integrity = {
    validated: 'Επιβεβαιωμένο διάστημα',
    partial: 'Μερική κάλυψη',
    unverified: 'Μη επιβεβαιωμένα όρια',
    inconsistent: 'Ασυνεπές διάστημα',
    unknown: 'Άγνωστα όρια',
};
function stintRows(d) {
    const rows = d.stints.map((s, i) => {
        const raw = ['validated', 'partial'].includes(s.integrity) && d.identity === 'verified' ? s.rawSummary : null;
        const metric = key => (raw ? `${duration(raw[key])} (n=${num(raw.count)})` : 'Μη διαθέσιμος');
        return `<tr>${i ? '' : `<th scope="rowgroup" rowspan="${d.stints.length}">${escape(label(d))}</th>`}<td>${num(s.stintNumber)}</td><td>${escape(s.compound ?? 'Μη διαθέσιμη')}</td><td>${s.tyreAgeAtStart === null ? 'Μη διαθέσιμη' : num(s.tyreAgeAtStart)}</td><td>${s.lapStart === null || s.lapEnd === null ? 'Μη διαθέσιμο' : `${num(s.lapStart)}–${num(s.lapEnd)}`}</td><td>${s.pitInLaps.length ? s.pitInLaps.map(num).join(', ') : 'Κανένας'}</td><td>${num(s.counts.observed)} / ${num(s.counts.timed)}</td><td>${metric('medianMs')}</td><td>${metric('minMs')}</td><td class="gp-pace-status">${escape(integrity[s.integrity])}${s.coverageReasons.length ? `<small>${escape(notes(s.coverageReasons, coverageReasons))}</small>` : ''}</td></tr>`;
    });
    // One tbody per driver so the name header spans that driver's stints.
    return `<tbody>${rows.length ? rows.join('') : `<tr><th scope="row">${escape(label(d))}</th><td colspan="${stintColumns.length - 1}">Δεν υπάρχουν αναφερόμενα stints.</td></tr>`}</tbody>`;
}
const stintColumns = [
    'Οδηγός',
    'Stint',
    'Γόμα',
    'Ηλικία ελαστικού στην αρχή (γύροι)',
    'Διάστημα γύρων',
    'Γύροι εισόδου στα pit',
    'Καταγεγραμμένοι / με χρόνο',
    'Διάμεσος',
    'Ελάχιστος καταγεγραμμένος χρόνος',
    'Κατάσταση και περιορισμοί',
];
function detail(d) {
    const name = label(d),
        rows = d.laps
            .map(
                l =>
                    `<tr><th scope="row">${num(l.lapNumber)}</th><td>${l.stintNumber === null ? 'Άγνωστο' : num(l.stintNumber)}</td><td>${duration(l.durationMs)}</td><td>${{ ELIGIBLE: 'Επιλέξιμος', EXCLUDED: 'Μη επιλέξιμος', UNKNOWN: 'Άγνωστη' }[l.eligibility]}</td><td>${escape(lapNotes(l.reasonCodes))}</td></tr>`
            )
            .join('');
    return `<details class="gp-pace-details"><summary>Καταγεγραμμένοι γύροι: ${escape(name)}</summary><p>Κάλυψη: ${{ full: 'πλήρης', partial: 'μερική', empty: 'χωρίς παρατηρήσεις' }[d.coverage]} · ${escape(notes(d.coverageReasons, coverageReasons))}. Γύροι που λείπουν: ${rangeText(d.missingLapRanges)}.</p>${table(`gp-pace-${d.driverNumber}-laps`, `Καταγεγραμμένοι γύροι: ${name}`, ['Γύρος', 'Stint', 'Καταγεγραμμένος χρόνος', 'Επιλεξιμότητα', 'Αιτία ή περιορισμός'], `<tbody>${rows}</tbody>`)}</details>`;
}
export function renderPaceSection(context, { number } = {}) {
    if (typeof number !== 'string' || !/^\d{2}$/.test(number) || !valid(context))
        throw new TypeError('Invalid pace context or number');
    const lede =
        context.status === 'unavailable'
            ? unavailable[context.reason]
            : 'Καταγεγραμμένοι γύροι και αναφερόμενα stints από την πηγή για τη συνεδρία αγώνα.';
    let body = '';
    if (context.status === 'available') {
        const c = context.counts,
            days = [...new Set(context.sources.map(s => s.observedAt.slice(0, 10)))]
                .sort()
                .map(day => `<time datetime="${day}">${day} UTC</time>`)
                .join(', ');
        body = `<p>Κάλυψη: ${{ full: 'πλήρης', partial: 'μερική', empty: 'χωρίς παρατηρήσεις' }[context.coverage]} · ${escape(notes(context.coverageReasons, coverageReasons))}. Καταγεγραμμένοι γύροι: ${num(c.observed)}, με έγκυρο χρόνο: ${num(c.timed)}, επιλέξιμοι: ${num(c.eligible)}, μη επιλέξιμοι: ${num(c.excluded)}, άγνωστη επιλεξιμότητα: ${num(c.unknown)}. Δείγμα: ${c.unknown ? 'ακατάλληλο' : 'κενό'}.</p><p>Ο 1ος γύρος, οι γύροι εισόδου και εξόδου pit και οι μη έγκυροι χρόνοι αποκλείονται από το επιλέξιμο δείγμα. Ο διάμεσος και ο ελάχιστος χρόνος κάθε stint υπολογίζονται από όλους τους έγκυρους καταγεγραμμένους χρόνους του, μαζί με αυτούς τους γύρους· δεν υπολογίζονται για stints με μη επιβεβαιωμένα όρια. Υπόμνημα πινάκων γύρων: «Άγνωστη» επιλεξιμότητα σημαίνει ότι δεν έχει τεκμηριωθεί αν ο γύρος επηρεάστηκε από εξουδετέρωση (VSC, Safety Car ή σημαίες).</p><p>Περιγραφική σύνοψη καταγεγραμμένων χρόνων γύρων. Οι χρόνοι περιλαμβάνουν διαφορετικές συνθήκες, pit και πιθανή εξουδετέρωση. Δεν αποτελούν σύγκριση οδηγών ή γομών.</p><p>Δεν έχει τεκμηριωθεί η αντιστοίχιση των μηνυμάτων εξουδετέρωσης στους γύρους κάθε οδηγού. Δεν παρουσιάζεται δείγμα επιβεβαιωμένων καθαρών γύρων.</p>${table('gp-pace-overview', 'Σύνοψη καταγεγραμμένων stints ανά οδηγό', stintColumns, context.drivers.map(stintRows).join(''))}${context.drivers.map(detail).join('')}<p class="gp-pace-source">Πηγή: <a href="${escape(context.attribution.url)}">OpenF1</a>. Ανεπίσημη πηγή, χωρίς σύνδεση με τη Formula 1. Παράγωγα δεδομένα υπό <a href="${escape(context.attribution.licenseUrl)}">CC BY-NC-SA 4.0</a>. Ημερομηνίες ανάκτησης: ${days}.</p>`;
    }
    return `<section class="race-desk-section gp-pace" aria-labelledby="gp-pace-title"><div class="race-desk-section-head"><div><p class="race-desk-kicker">${escape(number)} / ΡΥΘΜΟΣ ΑΓΩΝΑ &amp; STINTS</p><h2 id="gp-pace-title">Ρυθμός αγώνα &amp; stints</h2></div><p>${escape(lede)}</p></div>${body}</section>`;
}
