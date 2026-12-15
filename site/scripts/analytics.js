// analytics.js — GA4 after explicit opt-in, plus internal page click tracking when analytics is granted.
(function () {
    'use strict';

    let TRACKING_ID = 'G-X68J6MQKSM';
    let STORAGE_KEY = 'f1stories-cookie-consent-v1';
    let SCRIPT_SRC = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(TRACKING_ID);
    let scriptInjected = false;
    let articleLoading = detectPageType(window.location.pathname) === 'article' && document.readyState !== 'complete';
    let consentInitialized = false;
    let analyticsConfigured = false;
    let clickTrackingBound = false;
    let CLICK_EVENT_NAME = 'internal_page_click';
    let ARTICLE_ENGAGEMENT_SECONDS = 30;
    let ARTICLE_ENGAGEMENT_SCROLL_DEPTH = 50;

    function readConsent() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY));
        } catch (_) {
            return null;
        }
    }

    function ensureGtag() {
        window.dataLayer = window.dataLayer || [];
        if (typeof window.gtag !== 'function') {
            window.gtag = function () {
                window.dataLayer.push(arguments);
            };
        }
    }

    function buildConsentState(consent) {
        let analyticsGranted = !!(consent && consent.analytics === true);
        return {
            analytics_storage: analyticsGranted ? 'granted' : 'denied',
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied',
        };
    }

    function hasAnalyticsConsent(consent) {
        return !!(consent && consent.analytics === true);
    }

    function applyGaDisable(consent) {
        window['ga-disable-' + TRACKING_ID] = !hasAnalyticsConsent(consent);
    }

    function clearGaCookies() {
        let names = document.cookie
            ? document.cookie.split(';').map(function (part) {
                  return part.split('=')[0].trim();
              })
            : [];
        names.forEach(function (name) {
            if (!/^_ga(?:_|$)/.test(name) && name !== '_gid' && name !== '_gat') return;
            document.cookie = name + '=; Max-Age=0; path=/; SameSite=Lax';
            document.cookie =
                name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=' + window.location.hostname;
        });
    }

    function injectScript() {
        if (scriptInjected || articleLoading) return;
        scriptInjected = true;

        let script = document.createElement('script');
        script.async = true;
        script.src = SCRIPT_SRC;
        document.head.appendChild(script);
    }

    function detectPageType(pathname) {
        if (pathname === '/' || pathname === '/index.html') return 'home';
        if (pathname.indexOf('/blog-module/blog-entries/') !== -1) return 'article';
        if (pathname.indexOf('/blog-module/blog/') !== -1) return 'blog_index';
        if (pathname.indexOf('/standings/') !== -1) return 'standings';
        if (pathname.indexOf('/privacy/') !== -1) return 'legal';
        return 'page';
    }

    function analyticsPageLocation() {
        let url = new URL(window.location.href);
        let allowedParams = [
            'utm_source',
            'utm_medium',
            'utm_campaign',
            'utm_term',
            'utm_content',
            'gclid',
            'gbraid',
            'wbraid',
        ];
        let campaign = new URLSearchParams();
        allowedParams.forEach(function (name) {
            let value = url.searchParams.get(name);
            if (value) campaign.set(name, value);
        });
        return url.origin + url.pathname + (campaign.toString() ? '?' + campaign.toString() : '');
    }

    function getArticleIdFromUrl(url) {
        let match = String(url || '').match(/\/blog-entries\/([^/]+)\/article\.html(?:$|[?#])/);
        return match ? match[1] : '';
    }

    function isInternalPageLink(anchor) {
        if (!anchor || !anchor.href) return false;
        if (anchor.hasAttribute('download')) return false;

        let rawHref = anchor.getAttribute('href') || '';
        if (!rawHref || rawHref.charAt(0) === '#') return false;
        if (/^(mailto:|tel:|javascript:)/i.test(rawHref)) return false;

        let url;
        try {
            url = new URL(anchor.href, window.location.href);
        } catch (_) {
            return false;
        }

        if (url.origin !== window.location.origin) return false;
        if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash)
            return false;
        if (/\.(pdf|zip|csv|mp3|png|jpe?g|webp|avif|svg)$/i.test(url.pathname)) return false;

        return (
            url.pathname === '/' ||
            /\/$/.test(url.pathname) ||
            /\.html$/i.test(url.pathname) ||
            !/\.[a-z0-9]+$/i.test(url.pathname)
        );
    }

    function getLinkText(anchor) {
        let text = (anchor.getAttribute('aria-label') || anchor.textContent || '').replace(/\s+/g, ' ').trim();
        if (text) return text.slice(0, 120);
        let img = anchor.querySelector && anchor.querySelector('img[alt]');
        return img
            ? String(img.getAttribute('alt') || '')
                  .trim()
                  .slice(0, 120)
            : '';
    }

    function classifyLink(anchor) {
        if (!anchor) return 'page';
        if (anchor.closest('.share-buttons')) return 'article_share';
        if (anchor.relList && anchor.relList.contains('sponsored')) return 'sponsor';
        if (anchor.closest('.sponsor-logos, .sponsor-strip')) return 'sponsor';
        if (anchor.closest('.social-links, .social-links-row')) return 'social';
        if (anchor.matches('.cta-button, .hero-listen')) return 'cta';
        if (anchor.matches('.article-card, .blog-card-link, .article-nav-link, #prev-article-link, #next-article-link'))
            return 'article_link';
        if (anchor.closest('.blog-posts, #articles-grid, .article-navigation')) return 'article_link';
        if (anchor.closest('.blog-nav, #nav-mobile')) return 'navigation';
        if (anchor.closest('footer')) return 'footer';
        return 'page';
    }

    // Beacon transport survives the unload, so the browser navigates natively.
    function trackInternalPageClick(anchor, destination) {
        if (!hasAnalyticsConsent(readConsent()) || typeof window.gtag !== 'function') return;

        let articleId = getArticleIdFromUrl(destination.href);
        let params = {
            link_url: destination.origin + destination.pathname,
            link_path: destination.pathname,
            link_text: getLinkText(anchor),
            link_section: classifyLink(anchor),
            source_path: window.location.pathname,
            source_type: detectPageType(window.location.pathname),
            destination_type: detectPageType(destination.pathname),
            transport_type: 'beacon',
        };

        if (articleId) params.article_id = articleId;

        window.gtag('event', CLICK_EVENT_NAME, params);
    }

    function shareMethodForHost(hostname) {
        hostname = String(hostname || '').toLowerCase();
        if (hostname.indexOf('whatsapp.') !== -1 || hostname === 'wa.me') return 'whatsapp';
        if (hostname === 'x.com' || hostname === 'twitter.com') return 'x';
        if (hostname === 'facebook.com' || hostname === 'm.facebook.com') return 'facebook';
        if (hostname === 't.me' || hostname === 'telegram.me') return 'telegram';
        return 'social_link';
    }

    function trackOutboundClick(anchor) {
        if (!hasAnalyticsConsent(readConsent()) || typeof window.gtag !== 'function' || anchor.hasAttribute('download'))
            return;
        let rawHref = anchor.getAttribute('href') || '';
        if (!rawHref || /^(mailto:|tel:|javascript:)/i.test(rawHref)) return;

        let destination;
        try {
            destination = new URL(anchor.href, window.location.href);
        } catch (_) {
            return;
        }
        if (!/^https?:$/.test(destination.protocol) || destination.origin === window.location.origin) return;

        let isShare = !!anchor.closest('.share-buttons');
        let params = {
            destination_domain: destination.hostname,
            link_section: classifyLink(anchor),
            link_text: getLinkText(anchor),
            source_path: window.location.pathname,
            source_type: detectPageType(window.location.pathname),
            transport_type: 'beacon',
        };
        if (anchor.relList && anchor.relList.contains('sponsored')) params.sponsored = true;

        let articleId = getArticleIdFromUrl(window.location.pathname);
        if (articleId) params.article_id = articleId;

        if (isShare) {
            params.method = shareMethodForHost(destination.hostname);
            window.gtag('event', 'article_share', params);
        } else {
            window.gtag('event', 'outbound_click', params);
        }
    }

    function bindInternalClickTracking() {
        if (clickTrackingBound) return;
        clickTrackingBound = true;

        document.addEventListener('click', function (event) {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            )
                return;

            let anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
            if (!anchor) return;
            if (!isInternalPageLink(anchor)) {
                trackOutboundClick(anchor);
                return;
            }

            let destination;
            try {
                destination = new URL(anchor.href, window.location.href);
            } catch (_) {
                return;
            }

            trackInternalPageClick(anchor, destination);
        });
    }

    function bindArticleEngagementTracking() {
        let articleId = getArticleIdFromUrl(window.location.pathname);
        if (!articleId) return;

        let activeSeconds = 0;
        let maxScrollDepth = 0;
        let sent = false;

        function updateScrollDepth() {
            let pageHeight = document.documentElement.scrollHeight;
            let scrollable = Math.max(1, pageHeight - window.innerHeight);
            let scrollY = window.pageYOffset || document.documentElement.scrollTop || 0;
            let depth =
                pageHeight <= window.innerHeight ? 100 : Math.min(100, Math.round((scrollY / scrollable) * 100));
            maxScrollDepth = Math.max(maxScrollDepth, depth);
        }

        function maybeSend() {
            if (sent || activeSeconds < ARTICLE_ENGAGEMENT_SECONDS || maxScrollDepth < ARTICLE_ENGAGEMENT_SCROLL_DEPTH)
                return;
            sent = true;
            window.f1storiesAnalytics.trackEvent('article_engaged', {
                article_id: articleId,
                engaged_seconds: ARTICLE_ENGAGEMENT_SECONDS,
                scroll_depth: ARTICLE_ENGAGEMENT_SCROLL_DEPTH,
            });
            window.clearInterval(timer);
        }

        const timer = window.setInterval(function () {
            if (document.visibilityState === 'visible' && hasAnalyticsConsent(readConsent())) activeSeconds++;
            maybeSend();
        }, 1000);
        window.addEventListener(
            'scroll',
            function () {
                updateScrollDepth();
                maybeSend();
            },
            { passive: true }
        );
        updateScrollDepth();
    }

    function configureAnalytics(consent) {
        applyGaDisable(consent);
        ensureGtag();
        if (!consentInitialized) {
            window.gtag('consent', 'default', buildConsentState(consent));
            window.gtag('set', 'ads_data_redaction', true);
            consentInitialized = true;
        } else {
            window.gtag('consent', 'update', buildConsentState(consent));
        }

        if (!hasAnalyticsConsent(consent)) {
            clearGaCookies();
            return;
        }

        injectScript();
        if (!analyticsConfigured) {
            window.gtag('js', new Date());
            window.gtag('config', TRACKING_ID, {
                transport_type: 'beacon',
                page_location: analyticsPageLocation(),
            });
            analyticsConfigured = true;
        }
    }

    window.f1storiesAnalytics = {
        trackEvent: function (name, params) {
            if (!name || !hasAnalyticsConsent(readConsent())) return;
            ensureGtag();
            params = Object.assign({ transport_type: 'beacon' }, params || {});
            window.gtag('event', name, params);
        },
        getConsentState: function () {
            return buildConsentState(readConsent());
        },
    };

    // Keep article images ahead of the opted-in analytics download.
    if (articleLoading)
        window.addEventListener(
            'load',
            function () {
                articleLoading = false;
                if (window['ga-disable-' + TRACKING_ID] === false) injectScript();
            },
            { once: true }
        );

    configureAnalytics(readConsent());
    bindInternalClickTracking();
    bindArticleEngagementTracking();

    window.addEventListener('f1stories:cookie-consent-changed', function (event) {
        configureAnalytics(event.detail || readConsent());
    });
})();
