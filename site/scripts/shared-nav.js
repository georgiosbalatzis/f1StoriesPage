// shared-nav.js — Shared navbar, theme toggle, countdown, scroll-to-top, reading progress
// Replaces duplicated inline scripts in index.html, blog/index.html, blog/template.html, episodes/index.html
(function () {
    'use strict';

    let THEME_KEY = 'f1stories-theme';

    function storeTheme(theme) {
        try {
            localStorage.setItem(THEME_KEY, theme);
        } catch (_) {}

        try {
            sessionStorage.removeItem(THEME_KEY);
        } catch (_) {}
    }

    // ── Navbar Hamburger & Scroll ────────────────
    let hamburger = document.getElementById('nav-hamburger');
    let mobileMenu = document.getElementById('nav-mobile');
    let blogNav = document.getElementById('blog-nav');
    if (blogNav) {
        blogNav.querySelectorAll('.blog-nav-link.active, .blog-nav-mobile-link.active').forEach(function (link) {
            link.setAttribute('aria-current', 'page');
        });
    }

    function ensureNavThemeButton() {
        let navRight = document.querySelector('.blog-nav-right');
        if (!navRight || navRight.querySelector('.theme-toggle-nav-btn')) return;

        let source = document.querySelector('.theme-toggle-menu-btn, body > .theme-toggle-btn');
        if (!source) return;

        let button = source.cloneNode(true);
        button.removeAttribute('id');
        button.className = 'theme-toggle-btn theme-toggle-nav-btn';
        button.querySelectorAll('span').forEach(function (label) {
            label.remove();
        });

        if (hamburger && hamburger.parentNode === navRight) {
            navRight.insertBefore(button, hamburger);
        } else {
            navRight.appendChild(button);
        }
    }

    ensureNavThemeButton();

    let navSnapshot;
    function loadNavSnapshot() {
        if (!navSnapshot) {
            let controller = new AbortController();
            let timer = setTimeout(function () {
                controller.abort();
            }, 3000);
            navSnapshot = fetch('/data/nav-snapshot.json', { signal: controller.signal })
                .then(function (response) {
                    return response.ok ? response.json() : null;
                })
                .catch(function () {
                    return null;
                })
                .finally(function () {
                    clearTimeout(timer);
                });
        }
        return navSnapshot;
    }

    // ── Navbar audio player ──────────────────────
    // Only the latest episode plays. A listener who pressed play can resume on the next page in the same tab.
    let BETCAST_FEED = 'https://anchor.fm/s/101588098/podcast/rss';

    function safeAudioUrl(value) {
        if (typeof value !== 'string' || value.length > 2048) return '';
        try {
            let url = new URL(value).href;
            return url.length <= 2048 &&
                /^https:\/\/(?:anchor\.fm\/s\/101588098\/|d3ctxlq1ktw2nl\.cloudfront\.net\/staging\/)/.test(url)
                ? url
                : '';
        } catch (_) {
            return '';
        }
    }

    // Feeds list the newest episode first.
    function newestEnclosure(xml) {
        let item = new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('item')[0];
        let tags = item ? item.getElementsByTagName('enclosure') : [];
        for (let i = 0; i < tags.length; i++) {
            let href = tags[i].getAttribute('url') || '';
            if (/^audio\//i.test(tags[i].getAttribute('type') || '') || /\.(mp3|m4a|aac|ogg)(\?|$)/i.test(href)) {
                let safe = safeAudioUrl(href);
                if (safe) return safe;
            }
        }
        return '';
    }

    function initAudioPlayer() {
        // Article embeds are whole pages in iframes that share this tab's sessionStorage: each would otherwise
        // resume the episode again as it scrolls into view. Only the top-level page ever hosts the player.
        if (window.self !== window.top || /[?&]embed=1(?:&|$)/.test(window.location.search)) return;
        let navRight = document.querySelector('.blog-nav-right');
        if (!navRight || navRight.querySelector('.nav-audio')) return;

        function el(tag, className) {
            let node = document.createElement(tag);
            node.className = className;
            return node;
        }
        // Two identical faces: ink underneath, a red copy on top that --p opens from the left (see shared-nav.css).
        function face(extraClass) {
            let node = el('span', 'nav-audio-face' + (extraClass ? ' ' + extraClass : ''));
            node.appendChild(el('span', 'nav-audio-glyph')).setAttribute('aria-hidden', 'true');
            let word = el('span', 'nav-audio-word');
            if (extraClass) {
                word.setAttribute('data-label', 'ON AIR.');
            } else {
                word.appendChild(document.createTextNode('ON AIR'));
                word.appendChild(el('i', '')).textContent = '.';
            }
            node.appendChild(word);
            return node;
        }
        let root = el('div', 'nav-audio');
        let button = el('button', 'nav-audio-btn');
        button.type = 'button';
        button.appendChild(face(''));
        let fillFace = face('nav-audio-face--fill');
        fillFace.setAttribute('aria-hidden', 'true');
        button.appendChild(fillFace);
        let note = el('span', 'nav-audio-note');
        note.setAttribute('role', 'status');
        root.appendChild(button);
        root.appendChild(note);
        navRight.insertBefore(root, navRight.firstChild);

        let STORE_KEY = 'f1stories-audio';
        let ready = false;
        let url = '';
        let audio = null;
        let active = false;
        let buffering = false;
        let leaving = false;
        let lastSave = 0;
        let resumeAt = 0;
        let ratio = 0;
        let noteTimer = 0;

        function render() {
            root.classList.toggle('is-active', active);
            // Keep the complete visible label, including punctuation, in the accessible name.
            button.setAttribute('aria-label', (active ? 'Παύση ' : 'Αναπαραγωγή ') + 'BetCast, ON AIR.');
            button.setAttribute('aria-busy', String(active && buffering));
        }

        // How much of the episode has played, 0..1: the red fill of the box. instant skips the sweep on page load.
        function setProgress(next, instant) {
            ratio = next > 0 ? Math.min(next, 1) : 0;
            if (instant) root.classList.add('is-instant');
            root.style.setProperty('--p', (ratio * 100).toFixed(2) + '%');
            if (instant) {
                void root.offsetWidth;
                root.classList.remove('is-instant');
            }
        }

        function ratioOf(time) {
            return audio && isFinite(audio.duration) && audio.duration > 0 ? Math.min(time / audio.duration, 1) : ratio;
        }

        function tell(message) {
            note.textContent = message;
            clearTimeout(noteTimer);
            noteTimer = setTimeout(function () {
                note.textContent = '';
            }, 5000);
        }

        // Pages are separate documents, so the tab's sessionStorage carries "is it playing, and where" to the next one.
        function readSaved() {
            try {
                let saved = JSON.parse(sessionStorage.getItem(STORE_KEY));
                return saved && typeof saved === 'object' ? saved : null;
            } catch (_) {
                return null;
            }
        }

        function save(playing, time) {
            if (leaving || !url) return;
            try {
                sessionStorage.setItem(
                    STORE_KEY,
                    JSON.stringify({
                        url: url,
                        playing: playing,
                        time: time || 0,
                        ratio: ratioOf(time || 0),
                        at: Date.now(),
                    })
                );
            } catch (_) {}
        }

        function stop() {
            active = false;
            if (audio) audio.pause();
            render();
        }

        function fail() {
            if (!active) return;
            stop();
            tell('Ο ήχος δεν είναι διαθέσιμος αυτή τη στιγμή.');
        }

        function ensureAudio() {
            if (audio) return audio;
            audio = new Audio();
            audio.preload = 'none';
            audio.loop = false; // one episode: when it ends, nothing else starts
            ['waiting', 'playing', 'pause'].forEach(function (name) {
                audio.addEventListener(name, function () {
                    buffering = name === 'waiting';
                    if (name === 'pause') {
                        // Media keys and headphone buttons can pause outside our button.
                        active = false;
                        save(false, audio.ended ? 0 : audio.currentTime);
                    }
                    render();
                });
            });
            audio.addEventListener('timeupdate', function () {
                setProgress(ratioOf(audio.currentTime));
                let now = Date.now();
                if (active && now - lastSave > 1000) {
                    lastSave = now;
                    save(true, audio.currentTime);
                }
            });
            audio.addEventListener('ended', function () {
                stop();
                setProgress(0); // finished: the box empties and nothing else starts
            });
            audio.addEventListener('error', fail);
            return audio;
        }

        // silent: a resume after navigation may be refused by the browser's autoplay rules; that just leaves it paused.
        function begin(seekTo, silent) {
            let player = ensureAudio();
            if (player.getAttribute('src') !== url) {
                player.src = url;
                if (seekTo > 1) {
                    player.addEventListener('loadedmetadata', function seek() {
                        player.removeEventListener('loadedmetadata', seek);
                        try {
                            if (!isFinite(player.duration) || seekTo < player.duration - 1) player.currentTime = seekTo;
                        } catch (_) {}
                    });
                }
            }
            function refuse() {
                if (silent) {
                    active = false;
                    save(false, seekTo);
                    render();
                } else fail();
            }
            active = true;
            save(true, seekTo);
            render();
            let started;
            try {
                started = player.play();
            } catch (_) {
                refuse();
                return;
            }
            if (started && started.catch) {
                started.catch(function (error) {
                    if (!error || error.name !== 'AbortError') refuse();
                });
            }
        }

        button.addEventListener('click', function () {
            if (!ready) return;
            if (active) {
                stop();
                return;
            }
            if (!url) {
                tell('Ο ήχος δεν είναι διαθέσιμος αυτή τη στιγμή.');
                return;
            }
            begin(resumeAt, false);
        });

        window.addEventListener('pagehide', function () {
            if (audio) save(active, audio.ended ? 0 : audio.currentTime);
            leaving = true;
        });
        window.addEventListener('pageshow', function (event) {
            if (event.persisted) leaving = false;
        });

        function accept(latest) {
            ready = true;
            url = latest;
            // Only the same (latest) episode carries over; a new episode starts fresh.
            let saved = readSaved();
            if (!url || !saved || saved.url !== url) return;
            let elapsed = saved.playing ? Math.min(Math.max((Date.now() - (saved.at || 0)) / 1000, 0), 10) : 0;
            resumeAt = Math.max(0, (Number(saved.time) || 0) + elapsed);
            setProgress(Number(saved.ratio) || 0, true);
            if (saved.playing) begin(resumeAt, true);
        }

        async function loadLatest() {
            let latest = '';
            try {
                let response = await fetch(BETCAST_FEED, { credentials: 'omit' });
                if (response.ok) latest = newestEnclosure(await response.text());
            } catch (_) {}
            accept(latest);
        }

        render();
        loadNavSnapshot().then(function (snapshot) {
            let latest = safeAudioUrl(snapshot && snapshot.audioUrl);
            if (latest) return accept(latest);
            // Wait for page load so the live feed never competes with the page.
            if (document.readyState === 'complete') loadLatest();
            else window.addEventListener('load', loadLatest, { once: true });
        });
    }

    initAudioPlayer();

    if (hamburger && mobileMenu) {
        function closeMobileMenu() {
            hamburger.classList.remove('open');
            mobileMenu.classList.remove('open');
            hamburger.setAttribute('aria-expanded', 'false');
        }

        hamburger.addEventListener('click', function () {
            hamburger.classList.toggle('open');
            mobileMenu.classList.toggle('open');
            hamburger.setAttribute('aria-expanded', mobileMenu.classList.contains('open') ? 'true' : 'false');
        });
        mobileMenu.querySelectorAll('a').forEach(function (link) {
            link.addEventListener('click', closeMobileMenu);
        });
        mobileMenu.addEventListener('focusout', function (event) {
            if (event.relatedTarget && event.relatedTarget !== hamburger && !mobileMenu.contains(event.relatedTarget))
                closeMobileMenu();
        });
        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape' || !mobileMenu.classList.contains('open')) return;
            closeMobileMenu();
            hamburger.focus();
        });
    }

    // ── Scroll to Top ────────────────────────────
    let scrollBtn = document.getElementById('scroll-to-top');
    let footerEl = document.querySelector('footer');
    let footerInView = false;

    function isNarrowScrollTopLayout() {
        return (
            !document.body.classList.contains('article-page') &&
            window.matchMedia &&
            window.matchMedia('(max-width: 1199px)').matches
        );
    }

    function setScrollTopButtonSuppressed(suppressed) {
        if (!scrollBtn) return;
        scrollBtn.classList.toggle('is-suppressed', suppressed);
        scrollBtn.tabIndex = suppressed ? -1 : 0;
        scrollBtn.setAttribute('aria-hidden', String(suppressed));
        if (suppressed && document.activeElement === scrollBtn) scrollBtn.blur();
    }

    function isFooterInView() {
        if (!footerEl) return false;
        let rect = footerEl.getBoundingClientRect();
        return rect.top < window.innerHeight && rect.bottom > 0;
    }

    if (scrollBtn) {
        scrollBtn.addEventListener('click', function () {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        setScrollTopButtonSuppressed(isNarrowScrollTopLayout());
    }

    if (footerEl && window.IntersectionObserver) {
        new IntersectionObserver(function (entries) {
            footerInView = entries[0].isIntersecting;
            setScrollTopButtonSuppressed(isNarrowScrollTopLayout() || footerInView);
        }).observe(footerEl);
    }

    window.addEventListener(
        'resize',
        function () {
            footerInView = isFooterInView();
            setScrollTopButtonSuppressed(isNarrowScrollTopLayout() || footerInView);
        },
        { passive: true }
    );

    // ── Theme Toggle ─────────────────────────────
    let themeButtons = Array.prototype.slice.call(document.querySelectorAll('.theme-toggle-btn'));

    function syncThemeToggleState() {
        let isLight = document.documentElement.getAttribute('data-theme') === 'light';
        themeButtons.forEach(function (themeBtn) {
            themeBtn.setAttribute('aria-pressed', String(isLight));
            themeBtn.setAttribute('aria-label', 'Φωτεινό θέμα');
        });
    }

    if (themeButtons.length) {
        syncThemeToggleState();
        themeButtons.forEach(function (themeBtn) {
            themeBtn.addEventListener('click', function () {
                let html = document.documentElement;
                let isLight = html.getAttribute('data-theme') === 'light';
                if (isLight) {
                    html.removeAttribute('data-theme');
                    storeTheme('dark');
                } else {
                    html.setAttribute('data-theme', 'light');
                    storeTheme('light');
                }
                syncThemeToggleState();
                if (window.syncThemeFavicon) window.syncThemeFavicon();
            });
        });
    }

    function getScrollTopThreshold() {
        let isMobile = window.matchMedia && window.matchMedia('(max-width: 767.98px)').matches;
        if (isMobile) return Math.max(900, Math.round(window.innerHeight * 1.2));
        return window.innerHeight * 2;
    }

    function updateScrollTopButton(scrollY) {
        if (!scrollBtn) return;
        if (!window.IntersectionObserver) footerInView = isFooterInView();
        setScrollTopButtonSuppressed(isNarrowScrollTopLayout() || footerInView);
        scrollBtn.classList.toggle('visible', scrollY > getScrollTopThreshold());
    }

    // ── Reading Progress Bar (article pages only) ─
    let progressBar = document.getElementById('reading-progress');

    function initHorizontalScrollCues() {
        let selector = '.tyre-pace-chart-scroll, .quali-race-chart-scroll, #category-strip, #author-strip, .legal-toc';
        let regions = new Map();
        let nextId = 0;
        function scan() {
            regions.forEach(function (state, scroller) {
                if (!scroller.isConnected) {
                    if (state.observer) state.observer.disconnect();
                    regions.delete(scroller);
                }
            });
            document.querySelectorAll(selector).forEach(function (scroller) {
                if (regions.has(scroller)) {
                    regions.get(scroller).update();
                    return;
                }
                let label = scroller.matches('.tyre-pace-chart-scroll')
                    ? 'οδηγούς'
                    : scroller.matches('.quali-race-chart-scroll')
                      ? 'ομάδες'
                      : scroller.id === 'category-strip'
                        ? 'θέματα'
                        : scroller.id === 'author-strip'
                          ? 'συντάκτες'
                          : 'ενότητες';
                let wrapper = document.createElement('div');
                wrapper.className =
                    'horizontal-scroll-region' + (scroller.matches('.legal-toc') ? ' legal-scroll-region' : '');
                scroller.parentNode.insertBefore(wrapper, scroller);
                let cue = document.createElement('div');
                cue.className = 'horizontal-scroll-cue';
                let description = document.createElement('span');
                description.id = 'horizontal-scroll-hint-' + ++nextId;
                description.textContent =
                    'Σύρε για ' +
                    (label === 'οδηγούς' || label === 'συντάκτες'
                        ? 'όλους τους '
                        : label === 'θέματα'
                          ? 'όλα τα '
                          : 'όλες τις ') +
                    label;
                cue.appendChild(description);
                let buttons = [-1, 1].map(function (direction) {
                    let button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = direction < 0 ? '←' : '→';
                    button.setAttribute(
                        'aria-label',
                        'Κύλιση ' + (direction < 0 ? 'αριστερά' : 'δεξιά') + ': ' + label
                    );
                    button.addEventListener('click', function () {
                        scroller.scrollBy({
                            left: direction * Math.max(140, scroller.clientWidth * 0.75),
                            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                        });
                    });
                    cue.appendChild(button);
                    return button;
                });
                wrapper.appendChild(cue);
                wrapper.appendChild(scroller);
                scroller.classList.add('horizontal-scroll-content');
                scroller.setAttribute(
                    'aria-describedby',
                    ((scroller.getAttribute('aria-describedby') || '') + ' ' + description.id).trim()
                );
                if (!scroller.matches('nav')) {
                    scroller.tabIndex = 0;
                    scroller.setAttribute('role', 'region');
                    scroller.setAttribute('aria-label', 'Οριζόντια κύλιση: ' + label);
                }
                let update = function () {
                    let maximum = scroller.scrollWidth - scroller.clientWidth;
                    cue.hidden = maximum <= 2 || !scroller.clientWidth;
                    buttons[0].disabled = scroller.scrollLeft <= 2;
                    buttons[1].disabled = scroller.scrollLeft >= maximum - 2;
                };
                scroller.addEventListener('scroll', update, { passive: true });
                let observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
                if (observer) {
                    observer.observe(scroller);
                    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
                }
                regions.set(scroller, { update: update, observer: observer });
                update();
            });
        }
        scan();
        new MutationObserver(function (records) {
            let relevant = records.some(function (record) {
                if (record.target.nodeType === 1 && record.target.closest(selector)) return true;
                return (
                    Array.prototype.some.call(record.addedNodes, containsScroller) ||
                    Array.prototype.some.call(record.removedNodes, containsScroller)
                );
            });
            if (relevant) scan();
        }).observe(document.body, { childList: true, subtree: true });
        function containsScroller(node) {
            return node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector));
        }
        window.addEventListener('resize', scan);
        if (document.fonts) document.fonts.ready.then(scan);
    }
    initHorizontalScrollCues();
    let articleEl = progressBar ? document.querySelector('.article-content') : null;
    let articleHeight = 0;
    let articleTop = 0;

    function measureArticle() {
        if (!articleEl) return;
        let scrollY = window.pageYOffset || document.documentElement.scrollTop;
        articleHeight = articleEl.offsetHeight || 1;
        articleTop = articleEl.getBoundingClientRect().top + scrollY;
    }

    if (articleEl) {
        measureArticle();
        window.addEventListener('resize', measureArticle, { passive: true });
        window.addEventListener('load', measureArticle, { once: true });
    }

    // ── Single consolidated scroll handler ───────
    if (blogNav || scrollBtn || progressBar) {
        let scrollTicking = false;
        window.addEventListener(
            'scroll',
            function () {
                if (scrollTicking) return;
                scrollTicking = true;
                requestAnimationFrame(function () {
                    let scrollY = window.pageYOffset || document.documentElement.scrollTop;
                    if (blogNav) {
                        blogNav.classList.toggle('scrolled', scrollY > 20);
                    }
                    updateScrollTopButton(scrollY);
                    if (progressBar && articleEl) {
                        let scrolled = scrollY - articleTop + window.innerHeight * 0.3;
                        let pct = Math.max(0, Math.min(100, (scrolled / articleHeight) * 100));
                        progressBar.style.transform = 'scaleX(' + pct / 100 + ')';
                    }
                    scrollTicking = false;
                });
            },
            { passive: true }
        );

        if (progressBar && articleEl) {
            // Initialise progress on load
            let initScrollY = window.pageYOffset || document.documentElement.scrollTop;
            let initScrolled = initScrollY - articleTop + window.innerHeight * 0.3;
            progressBar.style.transform = 'scaleX(' + Math.max(0, Math.min(1, initScrolled / articleHeight)) + ')';
        }
    }

    // ── Next Race Countdown ───────────────────────
    // Offline/pre-fetch calendar: race START instants (UTC) of the 2026 season, kept equal to the FIA schedule
    // (tools/build/__tests__/race-calendar.test.mjs checks rounds, instants and local start times).
    let FALLBACK_RACES = [
        { name: 'Australian GP', flag: '\u{1F1E6}\u{1F1FA}', date: '2026-03-08T04:00:00Z' },
        { name: 'Chinese GP', flag: '\u{1F1E8}\u{1F1F3}', date: '2026-03-15T07:00:00Z' },
        { name: 'Japanese GP', flag: '\u{1F1EF}\u{1F1F5}', date: '2026-03-29T05:00:00Z' },
        { name: 'Miami GP', flag: '\u{1F1FA}\u{1F1F8}', date: '2026-05-03T20:00:00Z' },
        { name: 'Canadian GP', flag: '\u{1F1E8}\u{1F1E6}', date: '2026-05-24T20:00:00Z' },
        { name: 'Monaco GP', flag: '\u{1F1F2}\u{1F1E8}', date: '2026-06-07T13:00:00Z' },
        { name: 'Catalunya GP', flag: '\u{1F1EA}\u{1F1F8}', date: '2026-06-14T13:00:00Z' },
        { name: 'Austrian GP', flag: '\u{1F1E6}\u{1F1F9}', date: '2026-06-28T13:00:00Z' },
        { name: 'British GP', flag: '\u{1F1EC}\u{1F1E7}', date: '2026-07-05T14:00:00Z' },
        { name: 'Belgian GP', flag: '\u{1F1E7}\u{1F1EA}', date: '2026-07-19T13:00:00Z' },
        { name: 'Hungarian GP', flag: '\u{1F1ED}\u{1F1FA}', date: '2026-07-26T13:00:00Z' },
        { name: 'Dutch GP', flag: '\u{1F1F3}\u{1F1F1}', date: '2026-08-23T13:00:00Z' },
        { name: 'Italian GP', flag: '\u{1F1EE}\u{1F1F9}', date: '2026-09-06T13:00:00Z' },
        { name: 'Spanish GP', flag: '\u{1F1EA}\u{1F1F8}', date: '2026-09-13T13:00:00Z' },
        { name: 'Azerbaijan GP', flag: '\u{1F1E6}\u{1F1FF}', date: '2026-09-26T11:00:00Z' },
        { name: 'Bahrain GP in Malaysia', flag: '\u{1F1F2}\u{1F1FE}', date: '2026-10-04T07:00:00Z' },
        { name: 'Singapore GP', flag: '\u{1F1F8}\u{1F1EC}', date: '2026-10-11T12:00:00Z' },
        { name: 'US GP', flag: '\u{1F1FA}\u{1F1F8}', date: '2026-10-25T20:00:00Z' },
        { name: 'Mexico City GP', flag: '\u{1F1F2}\u{1F1FD}', date: '2026-11-01T20:00:00Z' },
        { name: 'S\u00e3o Paulo GP', flag: '\u{1F1E7}\u{1F1F7}', date: '2026-11-08T17:00:00Z' },
        { name: 'Las Vegas GP', flag: '\u{1F1FA}\u{1F1F8}', date: '2026-11-22T04:00:00Z' },
        { name: 'Qatar GP', flag: '\u{1F1F6}\u{1F1E6}', date: '2026-11-29T16:00:00Z' },
        { name: 'Abu Dhabi GP', flag: '\u{1F1E6}\u{1F1EA}', date: '2026-12-06T13:00:00Z' },
    ];

    // Country → flag emoji mapping for Jolpica API responses
    let COUNTRY_FLAGS = {
        Australia: '\u{1F1E6}\u{1F1FA}',
        China: '\u{1F1E8}\u{1F1F3}',
        Japan: '\u{1F1EF}\u{1F1F5}',
        Bahrain: '\u{1F1E7}\u{1F1ED}',
        'Saudi Arabia': '\u{1F1F8}\u{1F1E6}',
        'United States': '\u{1F1FA}\u{1F1F8}',
        USA: '\u{1F1FA}\u{1F1F8}',
        'United States of America': '\u{1F1FA}\u{1F1F8}',
        Canada: '\u{1F1E8}\u{1F1E6}',
        Monaco: '\u{1F1F2}\u{1F1E8}',
        Spain: '\u{1F1EA}\u{1F1F8}',
        Austria: '\u{1F1E6}\u{1F1F9}',
        UK: '\u{1F1EC}\u{1F1E7}',
        'United Kingdom': '\u{1F1EC}\u{1F1E7}',
        'Great Britain': '\u{1F1EC}\u{1F1E7}',
        Belgium: '\u{1F1E7}\u{1F1EA}',
        Hungary: '\u{1F1ED}\u{1F1FA}',
        Netherlands: '\u{1F1F3}\u{1F1F1}',
        Italy: '\u{1F1EE}\u{1F1F9}',
        Azerbaijan: '\u{1F1E6}\u{1F1FF}',
        Singapore: '\u{1F1F8}\u{1F1EC}',
        Mexico: '\u{1F1F2}\u{1F1FD}',
        Brazil: '\u{1F1E7}\u{1F1F7}',
        Qatar: '\u{1F1F6}\u{1F1E6}',
        Malaysia: '\u{1F1F2}\u{1F1FE}',
        UAE: '\u{1F1E6}\u{1F1EA}',
        'United Arab Emirates': '\u{1F1E6}\u{1F1EA}',
    };

    // Consecutive F1 rounds are at least about five days apart, while start-time corrections differ by hours.
    const BUNDLED_RESTORE_GAP_MS = 3 * 24 * 60 * 60 * 1000;
    let RACES = FALLBACK_RACES;
    let calendarSource = 'fallback';
    // Set from a snapshot built after the season ended, when the next season had no published starts yet.
    let pendingSeason;
    let countdownNameEl = document.getElementById('next-race-name');
    let countdownEl = document.getElementById('race-countdown');
    let countdownMobileEl = document.getElementById('race-countdown-mobile');
    let countdownFlagEl = document.getElementById('race-flag-emoji');
    let countdownMobileRootEl = document.getElementById('nav-countdown-mobile');
    let countdownMobileFlagEl = countdownMobileRootEl
        ? countdownMobileRootEl.querySelector('[data-race-flag-mobile], .countdown-flag-mobile')
        : null;
    let countdownMobileFallbackIconEl = countdownMobileRootEl ? countdownMobileRootEl.querySelector('.icon, i') : null;
    let countdownTimer = null;

    RACES.forEach(function (r) {
        r.ts = new Date(r.date).getTime();
    });

    function getNextRace(now, races = RACES) {
        let next = null;
        for (let race of races) {
            if (race.ts > now && (!next || race.ts < next.ts)) next = race;
        }
        return next;
    }

    function fmtCountdown(ms) {
        if (ms <= 0) return 'ΕΚΚΙΝΗΣΗ!';
        let s = Math.floor(ms / 1000);
        let d = Math.floor(s / 86400);
        let h = Math.floor((s % 86400) / 3600);
        let m = Math.floor((s % 3600) / 60);
        let sec = s % 60;
        if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
        if (h > 0) return h + 'h ' + m + 'm ' + sec + 's';
        return m + 'm ' + sec + 's';
    }

    function fmtShort(ms) {
        if (ms <= 0) return 'Ξεκίνησε!';
        let s = Math.floor(ms / 1000);
        let d = Math.floor(s / 86400);
        let h = Math.floor((s % 86400) / 3600);
        let m = Math.floor((s % 3600) / 60);
        if (d > 0) return d + 'd ' + h + 'h';
        if (h > 0) return h + 'h ' + m + 'm';
        return m + 'm';
    }

    function getNextTickDelay(ms) {
        if (document.hidden) return 60000;
        if (ms > 86400000) return 60000;
        if (ms > 3600000) return 15000;
        return 1000;
    }

    function scheduleCountdown(ms) {
        if (countdownTimer) window.clearTimeout(countdownTimer);
        countdownTimer = window.setTimeout(tickCountdown, getNextTickDelay(ms));
    }

    function getCountryFlag(country) {
        let flag = COUNTRY_FLAGS[country];
        return typeof flag === 'string' ? flag : '\u{1F3C1}';
    }

    function getMobileFlagEl() {
        if (countdownMobileFlagEl) return countdownMobileFlagEl;
        if (!countdownMobileRootEl) return null;

        countdownMobileFlagEl = document.createElement('span');
        countdownMobileFlagEl.className = 'countdown-flag-mobile';
        countdownMobileFlagEl.setAttribute('data-race-flag-mobile', '');
        countdownMobileFlagEl.setAttribute('aria-hidden', 'true');

        if (countdownMobileEl) {
            countdownMobileRootEl.insertBefore(countdownMobileFlagEl, countdownMobileEl);
        } else {
            countdownMobileRootEl.appendChild(countdownMobileFlagEl);
        }

        if (countdownMobileFallbackIconEl) {
            countdownMobileFallbackIconEl.setAttribute('hidden', '');
        }

        return countdownMobileFlagEl;
    }

    function setMobileFlag(flag) {
        let flagEl = getMobileFlagEl();
        if (!flagEl) return;
        flagEl.textContent = flag || '\u{1F3C1}';
    }

    // This countdown always targets the RACE start (not FP1 or qualifying): say so for tooltips and screen readers,
    // with the start in the visitor's own time zone, and flag a schedule that has not been confirmed by the live API.
    let targetFormat = null;
    function labelCountdown(race) {
        let label = 'Αγώνας: ' + race.name;
        try {
            targetFormat =
                targetFormat ||
                new Intl.DateTimeFormat('el-GR', {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    hourCycle: 'h23',
                    timeZoneName: 'shortOffset',
                });
            label += ' · έναρξη ' + targetFormat.format(race.ts);
        } catch (_) {}
        if (calendarSource === 'fallback') label += ' · αποθηκευμένο πρόγραμμα';
        ['nav-countdown', 'nav-countdown-mobile'].forEach(function (id) {
            let el = document.getElementById(id);
            if (!el) return;
            el.setAttribute('role', 'group');
            el.setAttribute('aria-label', label);
            el.setAttribute('title', label);
            el.setAttribute('data-calendar-source', calendarSource);
        });
    }

    function tickCountdown() {
        let now = Date.now();
        let race = getNextRace(now);
        // Once the snapshot runs out, read the calendar live, unless the build already found the season over.
        let refresh = !race && calendarSource === 'snapshot' && pendingSeason !== new Date(now).getUTCFullYear() + 1;
        if (!race && calendarSource !== 'fallback') {
            let remaining = FALLBACK_RACES.filter(r => RACES.every(known => r.ts - known.ts > BUNDLED_RESTORE_GAP_MS));
            if ((race = getNextRace(now, remaining))) {
                RACES = remaining;
                calendarSource = 'fallback';
            }
        }
        if (!race) {
            let year = new Date(now).getUTCFullYear();
            let seasonKnown = RACES.some(function (r) {
                return new Date(r.ts).getUTCFullYear() === year;
            });
            if (countdownNameEl)
                countdownNameEl.textContent = seasonKnown ? 'Η σεζόν ολοκληρώθηκε' : 'Πρόγραμμα μη διαθέσιμο';
            if (countdownEl) countdownEl.textContent = seasonKnown ? year + 1 + ' προσεχώς' : 'Αναμονή προγράμματος';
            if (countdownMobileEl) countdownMobileEl.textContent = seasonKnown ? 'Τέλος' : 'Αναμονή';
            setMobileFlag(null);
            ['nav-countdown', 'nav-countdown-mobile'].forEach(function (id) {
                let el = document.getElementById(id);
                if (el)
                    ['aria-label', 'title'].forEach(function (a) {
                        el.removeAttribute(a);
                    });
            });
        } else {
            let ms = race.ts - now;
            if (countdownNameEl) countdownNameEl.textContent = race.name;
            if (countdownEl) countdownEl.textContent = fmtCountdown(ms);
            if (countdownMobileEl) countdownMobileEl.textContent = fmtShort(ms);
            if (countdownFlagEl) countdownFlagEl.textContent = race.flag;
            setMobileFlag(race.flag);
            labelCountdown(race);
            scheduleCountdown(ms);
        }
        if (refresh) loadLiveSchedule();
    }

    // ── Fetch live schedule from Jolpica (Ergast replacement) ──
    function validSchedule(races, year) {
        return (
            Array.isArray(races) &&
            races.length > 0 &&
            races.length <= 32 &&
            races.every(function (r) {
                return (
                    r &&
                    typeof r.name === 'string' &&
                    r.name.length <= 120 &&
                    r.name.trim() &&
                    typeof r.flag === 'string' &&
                    Number.isSafeInteger(r.ts) &&
                    new Date(r.ts).getUTCFullYear() === year
                );
            })
        );
    }

    function parseSnapshotRaces(snapshot) {
        let races = snapshot && snapshot.races;
        if (!Array.isArray(races) || !races.length || races.length > 32) return null;
        let parsed = races.map(function (r) {
            return r && typeof r.country === 'string' && r.country.trim() && r.country.length <= 80
                ? { name: r.name, flag: getCountryFlag(r.country), ts: r.ts }
                : null;
        });
        let year = new Date().getUTCFullYear();
        return validSchedule(parsed, year) || validSchedule(parsed, year + 1) ? parsed : null;
    }

    function parseJolpicaRaces(data) {
        try {
            let races = data.MRData.RaceTable.Races;
            return races.map(function (r) {
                let country = r.Circuit.Location.country;
                let flag = getCountryFlag(String(country || '').trim());
                // An unpublished start time cannot truthfully drive a countdown.
                if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}:\d{2}Z$/.test(r.time)) return null;
                let date = new Date(r.date + 'T' + r.time);
                if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== r.date) return null;
                return { name: r.raceName.replace('Grand Prix', 'GP'), flag: flag, ts: date.getTime() };
            });
        } catch (_) {
            return null;
        }
    }

    let liveRequested = false;
    function loadLiveSchedule() {
        if (liveRequested) return;
        liveRequested = true;
        let CACHE_KEY = 'f1s-schedule-v2';
        let CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours
        let now = Date.now();
        let year = new Date(now).getUTCFullYear();
        try {
            let cached = JSON.parse(sessionStorage.getItem(CACHE_KEY));
            if (
                cached &&
                typeof cached.ts === 'number' &&
                now >= cached.ts &&
                now - cached.ts < CACHE_TTL &&
                validSchedule(cached.races, year)
            ) {
                RACES = cached.races;
                calendarSource = 'cache';
                tickCountdown();
                return;
            }
        } catch (_) {}

        fetch('https://api.jolpi.ca/ergast/f1/' + year + '.json')
            .then(function (r) {
                return r.ok ? r.json() : Promise.reject();
            })
            .then(function (data) {
                let parsed = parseJolpicaRaces(data);
                if (validSchedule(parsed, year)) {
                    RACES = parsed;
                    calendarSource = 'live';
                    try {
                        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), races: parsed }));
                    } catch (_) {}
                    if (countdownTimer) window.clearTimeout(countdownTimer);
                    tickCountdown();
                }
            })
            .catch(function () {
                /* keep fallback */
            });
    }

    if (countdownNameEl || countdownEl || countdownMobileEl || countdownFlagEl) {
        tickCountdown(); // start immediately with fallback
        loadNavSnapshot().then(function (snapshot) {
            let races = parseSnapshotRaces(snapshot);
            if (!races) return loadLiveSchedule();
            RACES = races;
            calendarSource = 'snapshot';
            pendingSeason = snapshot.racesPending; // only ever equal to a year number below
            window.clearTimeout(countdownTimer);
            tickCountdown();
        });
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) {
                if (countdownTimer) {
                    window.clearTimeout(countdownTimer);
                    countdownTimer = null;
                }
                return;
            }
            tickCountdown();
        });
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-current-year]'), function (node) {
        node.textContent = String(new Date().getFullYear());
    });
})();
