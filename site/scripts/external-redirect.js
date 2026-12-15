(function () {
    'use strict';

    let target = document.querySelector('meta[name="f1s-redirect-target"]');
    let url = target ? target.getAttribute('content') : '';

    if (url) {
        let targetUrl = new URL(url, window.location.href);
        targetUrl.search = window.location.search;
        targetUrl.hash = window.location.hash;
        let fallback = document.querySelector('body a');
        if (fallback) fallback.href = targetUrl.href;
        window.location.replace(targetUrl.href);
    }
})();
