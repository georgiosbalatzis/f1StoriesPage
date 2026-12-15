export function createSvgIcon(iconId, extraClass) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', extraClass ? `icon ${extraClass}` : 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${iconId}`);
    svg.appendChild(use);
    return svg;
}

export function setIconText(el, iconId, text, options = {}) {
    const nodes = [createSvgIcon(iconId, options.iconClass || '')];
    if (text) nodes.push(document.createTextNode(` ${text}`));
    el.replaceChildren(...nodes);
    return el;
}

export function setBusyText(el, text) {
    return setIconText(el, 'fa-spinner', text, { iconClass: 'fa-spin' });
}

export function createStatusMessage(className, text, iconId, iconClass) {
    const div = document.createElement('div');
    div.className = className;
    if (iconId) {
        div.appendChild(createSvgIcon(iconId, iconClass));
        div.appendChild(document.createTextNode(' '));
    }
    div.appendChild(document.createTextNode(text || ''));
    return div;
}

export function createMetaItem(iconId, text) {
    const span = document.createElement('span');
    span.appendChild(createSvgIcon(iconId));
    span.appendChild(document.createTextNode(` ${text || ''}`));
    return span;
}

export function createIconTextButton(className, title, iconId, text) {
    const button = document.createElement('button');
    button.className = className;
    button.title = title;
    return setIconText(button, iconId, text);
}

export function setTrustedHtml(el, html, reason) {
    if (!reason) {
        throw new Error('setTrustedHtml requires a short reason for the raw HTML sink.');
    }
    el.innerHTML = String(html == null ? '' : html);
    return el;
}

// JSZip (~100 KB) is only needed for ZIP import/export, so it loads on the first ZIP action.
let jszipPromise = null;
export function loadJSZip() {
    if (globalThis.JSZip) return Promise.resolve(globalThis.JSZip);
    if (!jszipPromise) {
        jszipPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/node_modules/jszip/dist/jszip.min.js';
            script.onload = () => resolve(globalThis.JSZip);
            script.onerror = () => {
                jszipPromise = null;
                reject(new Error('Η βιβλιοθήκη ZIP δεν φορτώθηκε. Δοκίμασε ξανά.'));
            };
            document.head.appendChild(script);
        });
    }
    return jszipPromise;
}
