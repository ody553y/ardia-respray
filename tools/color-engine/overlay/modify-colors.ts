// Respray's colour mapping. It replaces Dark Reader's modify-colors.ts with the same exports, so the rest of the engine
// (stylesheets, inline styles, variables, meta theme colour) keeps working. Dark Reader's own mapping is not used.
//
// The theme carries `respray`, a JSON string: { invert, contrast, brightness, saturation, primary, secondary }.
// primary and secondary are hex colours from style.js's palette, or null for "no tint". Both are used only when set.
import type {Theme} from '../../definitions';
import {getRegisteredColor, registerColor} from '../../inject/dynamic-theme/palette';
import type {HSLA, RGBA} from '../../utils/color';
import {hslToRGB, parseToHSLWithCache, rgbToHSL, rgbToHexString, rgbToString} from '../../utils/color';

interface Config {
    invert: boolean;
    pageDark: boolean;
    contrast: number;
    brightness: number;
    saturation: number;
    primary: HSLA | null;
    secondary: HSLA | null;
}

type Role = 'background' | 'text' | 'border';

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

let lastKey = '';
let lastConfig: Config | null = null;
const configFrom = (theme: Theme): Config => {
    const key = (theme as unknown as {respray: string}).respray || '';
    if (key === lastKey && lastConfig) {
        return lastConfig;
    }
    let raw: Partial<{invert: boolean; pageDark: boolean; contrast: number; brightness: number; saturation: number; primary: string | null; secondary: string | null}> = {};
    try {
        raw = JSON.parse(key || '{}');
    } catch {
        raw = {};
    }
    const config: Config = {
        invert: raw.invert === true,
        pageDark: raw.pageDark === true,
        contrast: typeof raw.contrast === 'number' ? raw.contrast : 1,
        brightness: typeof raw.brightness === 'number' ? raw.brightness : 1,
        saturation: typeof raw.saturation === 'number' ? raw.saturation : 1,
        primary: raw.primary ? parseToHSLWithCache(raw.primary) : null,
        secondary: raw.secondary ? parseToHSLWithCache(raw.secondary) : null,
    };
    lastKey = key;
    lastConfig = config;
    return config;
};

// Lightness goes through invert, then contrast around mid grey, then brightness. Polarity is kept: dark text stays dark
// wherever its background goes light, so contrast survives the mapping.
const lightnessOf = (l: number, config: Config) => {
    let out = config.invert ? 1 - l : l;
    out = clamp(0.5 + (out - 0.5) * config.contrast, 0, 1);
    return clamp(out * config.brightness, 0, 1);
};

// Relative luminance (WCAG) of an HSL colour.
const luminanceOf = (h: number, s: number, l: number): number => {
    const {r, g, b} = hslToRGB({h, s, l, a: 1});
    const lin = (c: number) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

// A colour is mapped without knowing what it sits on or what sits on it. Readability therefore rests on one rule: light
// stays light and dark stays dark (both swap when inverted), for text and for fills alike. Fills are then kept at or below
// DARK_FILL or at or above LIGHT_FILL, and text is fitted to 4.5:1 (WCAG AA) against the nearest fill of that kind.
const DARK_FILL = 0.13;
const LIGHT_FILL = 0.5;
const AA = 4.5;

// Moves lightness only, as little as possible, until luminance is at most / at least the target.
const atMost = (h: number, s: number, l: number, target: number): number => {
    if (luminanceOf(h, s, l) <= target) return l;
    let low = 0;
    let high = l;
    for (let i = 0; i < 20; i++) {
        const mid = (low + high) / 2;
        if (luminanceOf(h, s, mid) <= target) low = mid; else high = mid;
    }
    return low;
};
const atLeast = (h: number, s: number, l: number, target: number): number => {
    if (luminanceOf(h, s, l) >= target) return l;
    let low = l;
    let high = 1;
    for (let i = 0; i < 20; i++) {
        const mid = (low + high) / 2;
        if (luminanceOf(h, s, mid) >= target) high = mid; else low = mid;
    }
    return high;
};

const mapHSL = (hsl: HSLA, role: Role, config: Config): HSLA => {
    const {primary, secondary, invert} = config;
    const tinted = Boolean(primary && secondary);
    const sat = clamp(hsl.s * config.saturation, 0, 1);
    const l = lightnessOf(hsl.l, config);
    const a = hsl.a;
    if (!tinted && !invert) {
        return {h: hsl.h, s: sat, l, a}; // only the sliders moved: the site's own relations hold
    }
    const original = luminanceOf(hsl.h, hsl.s, hsl.l);
    const accent = hsl.s >= 0.3 && hsl.l > 0.15 && hsl.l < 0.85;
    if (role === 'text') {
        // Mid tones (grey captions, links) belong to the page itself, so they follow it.
        const light = original > 0.5 ? !invert : original < 0.12 ? invert : config.pageDark;
        const h = tinted ? (accent ? secondary!.h : primary!.h) : hsl.h;
        const s = tinted ? (accent ? (secondary!.s < 0.1 ? secondary!.s : clamp(secondary!.s, 0.25, 0.9)) : Math.min(primary!.s * 0.2, 0.12) + sat * 0.1) : sat;
        const base = tinted ? 0.06 + 0.9 * l : l;
        return {
            h, s, a,
            l: light ? atLeast(h, s, base, AA * (DARK_FILL + 0.05) - 0.05) : atMost(h, s, base, (LIGHT_FILL + 0.05) / AA - 0.05),
        };
    }
    if (role === 'border') {
        return tinted ? {h: primary!.h, s: primary!.s * 0.4, l: 0.2 + 0.6 * l, a} : {h: hsl.h, s: sat, l, a};
    }
    // Fills: neutral surfaces take bold shades of the primary, accents take the secondary. Inverted pages keep a soft
    // near-black floor, never pure black.
    const h = tinted ? (accent ? secondary!.h : primary!.h) : hsl.h;
    const s = tinted ? (accent ? secondary!.s : Math.min(0.95, primary!.s * 1.15)) : sat;
    const base = tinted ? (invert ? 0.14 + 0.8 * l : 0.1 + 0.72 * l) : Math.max(l, 0.1);
    // Below 0.36 white is the more readable label, which is how sites choose it for buttons.
    const dark = (original < 0.36) !== invert;
    return {h, s, a, l: dark ? atMost(h, s, base, DARK_FILL) : atLeast(h, s, base, LIGHT_FILL)};
};

const cache = new Map<string, string>();
export function clearColorModificationCache(): void {
    cache.clear();
}

const compute = (rgb: RGBA, role: Role, theme: Theme): string => {
    const config = configFrom(theme);
    const key = `${role}|${rgb.r},${rgb.g},${rgb.b},${rgb.a ?? 1}|${lastKey}`;
    const known = cache.get(key);
    if (known) {
        return known;
    }
    const mapped = hslToRGB(mapHSL(rgbToHSL(rgb), role, config));
    const value = mapped.a === 1 || mapped.a === undefined ? rgbToHexString({...mapped, a: 1}) : rgbToString(mapped);
    if (cache.size > 50000) {
        cache.clear();
    }
    cache.set(key, value);
    return value;
};

const modifyAndRegister = (type: Role, rgb: RGBA, theme: Theme, shouldRegister: boolean): string => {
    if (!shouldRegister) {
        return compute(rgb, type, theme);
    }
    const registered = getRegisteredColor(type, rgb);
    if (registered) {
        return registered;
    }
    return registerColor(type, rgb, compute(rgb, type, theme));
};

export const themeCacheKeys: Array<keyof Theme> = [
    'mode',
    'brightness',
    'contrast',
    'grayscale',
    'sepia',
    'darkSchemeBackgroundColor',
    'darkSchemeTextColor',
    'lightSchemeBackgroundColor',
    'lightSchemeTextColor',
    'respray' as keyof Theme,
];

export function modifyBackgroundColor(rgb: RGBA, theme: Theme, shouldRegisterColorVariable = true): string {
    return modifyAndRegister('background', rgb, theme, shouldRegisterColorVariable);
}

export function modifyForegroundColor(rgb: RGBA, theme: Theme, shouldRegisterColorVariable = true): string {
    return modifyAndRegister('text', rgb, theme, shouldRegisterColorVariable);
}

export function modifyBorderColor(rgb: RGBA, theme: Theme, shouldRegisterColorVariable = true): string {
    return modifyAndRegister('border', rgb, theme, shouldRegisterColorVariable);
}

export function modifyShadowColor(rgb: RGBA, theme: Theme): string {
    return modifyBackgroundColor(rgb, theme);
}

export function modifyGradientColor(rgb: RGBA, theme: Theme): string {
    return modifyBackgroundColor(rgb, theme);
}
