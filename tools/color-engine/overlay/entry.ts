// Respray's entry to Dark Reader's dynamic theme. Exposes globalThis.ResprayColorEngine = { apply, remove }.
import {createOrUpdateDynamicThemeInternal, removeDynamicTheme} from './inject/dynamic-theme/index';
import {modifyBackgroundColor} from './inject/dynamic-theme/modify-colors';
import type {DynamicThemeFix, Theme} from './definitions';
import {setFetchMethod} from './api/fetch';

type Settings = {
    palette: {primary: string; secondary: string} | null;
    invert: boolean;
    contrast: number;
    brightness: number;
    saturation: number;
    dark?: boolean; // what an earlier visit measured
    onTone?: (dark: boolean) => void;
};

// No image, video or canvas filtering: photos stay as they are.
const FIXES: Partial<DynamicThemeFix> = {
    invert: [],
    css: '',
    ignoreInlineStyle: [],
    ignoreImageAnalysis: ['*'],
    ignoreCSSUrl: [],
};

const BASE = {
    brightness: 100,
    contrast: 100,
    grayscale: 0,
    sepia: 0,
    useFont: false,
    fontFamily: '',
    textStroke: 0,
    engine: 'dynamicTheme',
    stylesheet: '',
    scrollbarColor: '',
    selectionColor: '',
    styleSystemControls: false,
    lightColorScheme: 'Default',
    darkColorScheme: 'Default',
    immediateModify: true,
} as unknown as Theme;

// Dark Reader's inline changes are its own custom properties and data-darkreader-* attributes. remove() takes exactly those
// off and leaves everything the page wrote since (sites move inline styles all the time), so nothing is put back.
const MARK = /^data-darkreader/;
const restoreInline = () => {
    document.querySelectorAll('*').forEach((el) => {
        for (const name of Array.from(el.getAttributeNames())) {
            if (MARK.test(name)) {
                el.removeAttribute(name);
            }
        }
        const style = (el as HTMLElement).style;
        if (style && style.length) {
            const own: string[] = [];
            for (let i = 0; i < style.length; i++) {
                if (style[i].startsWith('--darkreader-')) {
                    own.push(style[i]);
                }
            }
            own.forEach((name) => style.removeProperty(name));
        }
    });
};

// Whether the site's own design is dark. It can't be read at document_start (no page yet), and once the engine is on, the
// page shows mapped colours. So: an earlier answer is used first (settings.dark), the page is measured when it has settled,
// and a measurement taken with the engine on is turned back (inverting flips light and dark; nothing else does).
let active: {settings: Settings; dark: boolean} | null = null;
let recheck = 0;

// The page's backdrop. It is the site's own wherever the site sets one: this rule has no specificity and comes first, so
// any background on <body> beats it, and it is switched off while <html> has one. It sits on <body>, never on <html>,
// because <body>'s background only reaches past its own box while <html> has none.
const backdrop = document.createElement('style');
backdrop.setAttribute('data-respray-ui', 'respray-backdrop');
const paints = (el: Element): boolean => {
    const {backgroundColor, backgroundImage} = getComputedStyle(el);
    const alpha = backgroundColor.match(/[\d.]+/g)?.[3];
    return backgroundImage !== 'none' || alpha === undefined || Number(alpha) > 0;
};
const settleBackdrop = () => {
    const home = document.head ?? document.documentElement;
    if (!active || !home) return;
    if (backdrop.parentNode !== home) home.prepend(backdrop);
    const off = paints(document.documentElement) && !document.querySelector('style[data-respray-ui="respray-fallback"]');
    if (backdrop.sheet && backdrop.sheet.disabled !== off) backdrop.sheet.disabled = off;
};
// Sites switch themes by changing these.
const themeWatch = new MutationObserver(() => {
    settleBackdrop();
    if (document.readyState === 'complete') measureSoon();
});
const watchTheme = () => {
    if (!active) return;
    for (const el of [document.documentElement, document.body]) {
        if (el) themeWatch.observe(el, {attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode', 'theme']});
    }
    settleBackdrop();
};
// What the browser itself paints behind a site that sets no background at all.
const canvasDark = (): boolean => {
    const scheme = (document.querySelector('meta[name="color-scheme"]') as HTMLMetaElement | null)?.content
        || (active?.settings.invert ? '' : getComputedStyle(document.documentElement).colorScheme);
    return /\bdark\b/.test(scheme) && (!/\blight\b/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches);
};

const luminance = (el: Element): number | null => {
    const parts = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number);
    return parts && parts.length >= 3 && (parts[3] ?? 1) >= 0.5 ? (0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]) / 255 : null;
};
const shownDark = (): boolean | null => {
    if (!document.body || document.querySelector('style[data-respray-ui="hold"], style[data-respray-ui="respray-fallback"]')) {
        return null;
    }
    const sheet = backdrop.sheet;
    const was = sheet?.disabled;
    if (sheet) sheet.disabled = true; // our own backdrop says nothing about the site
    const bare = canvasDark() !== Boolean(active?.settings.invert);
    let dark = 0;
    let light = 0;
    for (const x of [0.1, 0.5, 0.9]) {
        for (const y of [0.15, 0.5, 0.85]) {
            let el: Element | null = document.elementsFromPoint(innerWidth * x, innerHeight * y)
                .find((e) => !e.closest('[data-respray-ui]') && !/^(IMG|VIDEO|CANVAS|IFRAME|PICTURE)$/.test(e.tagName)) ?? document.body;
            let lum: number | null = null;
            while (el && lum === null) {
                lum = luminance(el);
                el = el.parentElement;
            }
            // Past the end of a short <body>, the browser carries its colour on over the whole page.
            lum ??= luminance(document.body);
            if (lum === null ? bare : lum < 0.45) dark++; else light++;
        }
    }
    if (sheet) sheet.disabled = was!;
    return dark > light;
};
const siteDark = (): boolean | null => {
    const shown = shownDark();
    return shown === null ? null : shown !== Boolean(active?.settings.invert);
};

const render = () => {
    const {settings, dark} = active!;
    const theme = {
        ...BASE,
        mode: settings.invert ? 1 : 0,
        respray: JSON.stringify({
            invert: settings.invert,
            contrast: settings.contrast,
            brightness: settings.brightness,
            saturation: settings.saturation,
            primary: settings.palette ? settings.palette.primary : null,
            secondary: settings.palette ? settings.palette.secondary : null,
            pageDark: dark !== settings.invert, // the page as shown; text is fitted to it
        }),
        darkSchemeBackgroundColor: '#181a1b',
        darkSchemeTextColor: '#e8e6e3',
        lightSchemeBackgroundColor: '#ffffff',
        lightSchemeTextColor: '#000000',
    } as Theme;
    const base = dark ? {r: 0, g: 0, b: 0} : {r: 255, g: 255, b: 255};
    const rule = `:where(body) { background-color: ${modifyBackgroundColor(base, theme, false)}; }`;
    if (backdrop.textContent !== rule) backdrop.textContent = rule;
    settleBackdrop();
    createOrUpdateDynamicThemeInternal(theme, FIXES, false);
    settleBackdrop();
};
const measure = () => {
    if (!active) return;
    settleBackdrop();
    const dark = siteDark();
    if (dark === null) return;
    active.settings.onTone?.(dark);
    if (dark !== active.dark) {
        active.dark = dark;
        render();
    }
};
const measureSoon = () => {
    clearTimeout(recheck);
    recheck = setTimeout(measure, 500) as unknown as number;
};

const engine = {
    apply(settings: Settings) {
        const dark = active ? active.dark : settings.dark ?? siteDark() ?? false;
        const first = !active;
        active = {settings, dark};
        render();
        if (!first) return;
        watchTheme();
        if (document.readyState === 'loading') addEventListener('DOMContentLoaded', watchTheme, {once: true});
        if (document.readyState === 'complete') measureSoon();
        else addEventListener('load', measureSoon, {once: true});
    },
    remove() {
        active = null;
        clearTimeout(recheck);
        removeEventListener('load', measureSoon);
        removeEventListener('DOMContentLoaded', watchTheme);
        themeWatch.disconnect();
        backdrop.remove();
        removeDynamicTheme();
        restoreInline();
    },
};

(globalThis as unknown as {ResprayColorEngine: typeof engine}).ResprayColorEngine ??= engine;

// Cross-origin stylesheets are read through the extension's background worker (GET, no cookies, CSS only, size-capped).
setFetchMethod(async (url: string) => {
    const answer = await chrome.runtime.sendMessage({respray: 'css', url});
    if (!answer || !answer.ok) {
        throw new Error(answer && answer.error ? answer.error : 'stylesheet not available');
    }
    return new Response(answer.text, {status: 200, headers: {'content-type': 'text/css'}});
});
