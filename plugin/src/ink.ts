// The colour Ardia gives its own sidebar icons in a space.
// Ardia tells plugins the window's text colour (ardia/theme), but picks the sidebar's separately: on a space whose own
// colours are too pale for white (or too deep for black) it swaps to the other one. This is the same sum, from
// crates/ardia-theme/src/profile_theme.rs in Ardia 0.2.51 (ProfileTheme::shown, ThemeLook::opaque_tint, Theme::tinted).
// Ported and changed from Ardia, Copyright 2026 Mantra Patel, Apache License 2.0 (licenses/ardia-Apache-2.0.txt).
type RGB = [number, number, number];
type Look = { stops: { color: { r: number; g: number; b: number; a?: number } }[]; intensity?: number; translucency?: number; angle?: number };
type SpaceTheme = Look & { mode?: string; dark?: Look };

const clamp = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
const decode = (v: number) => Math.sign(v) * (Math.abs(v) <= 0.04045 ? Math.abs(v) / 12.92 : ((Math.abs(v) + 0.055) / 1.055) ** 2.4);
const encode = (v: number) => Math.sign(v) * (Math.abs(v) <= 0.0031308 ? Math.abs(v) * 12.92 : 1.055 * Math.abs(v) ** (1 / 2.4) - 0.055);
const oklab = (c: RGB): RGB => {
  const [r, g, b] = c.map(decode);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOklab = ([L, A, B]: RGB): RGB => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
};
const luminance = (c: RGB) => { const [r, g, b] = c.map((v) => decode(clamp(v))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

// The space's colour at one corner (0, 0) to the other (1, 1), over what shows through it.
const colourAt = (look: Look, dark: boolean, x: number, y: number): RGB => {
  const stops = look.stops.map(({ color: c }) => [c.r, c.g, c.b, c.a ?? 1]);
  const along = (degrees: number, half: (dx: number, dy: number) => number) => {
    const r = (degrees * Math.PI) / 180, dx = Math.sin(r), dy = -Math.cos(r);
    return clamp(((x - 0.5) * dx + (y - 0.5) * dy) / (2 * half(dx, dy)) + 0.5);
  };
  const angle = look.angle ?? 135;
  // Dividing by 0.75 comes before the clamp, so this one isn't clamped twice.
  const r = (angle * Math.PI) / 180;
  const t = clamp((((x - 0.5) * Math.sin(r) - (y - 0.5) * Math.cos(r)) / Math.SQRT2 + 0.5) / 0.75);
  const from = oklab(stops[0].slice(0, 3) as RGB), to = oklab((stops[1] ?? stops[0]).slice(0, 3) as RGB);
  let area = fromOklab(from.map((v, i) => v + (to[i] - v) * t) as RGB);
  if (stops[2]) {
    const a = along(angle + 45, (dx, dy) => (Math.abs(dx) + Math.abs(dy)) / 2) * stops[2][3];
    area = area.map((v, i) => v + (stops[2][i] - v) * a) as RGB;
  }
  const strength = 0.2 + 0.55 * clamp(look.intensity ?? 0.6), through = clamp(look.translucency ?? 1);
  const alpha = 1 - through * (1 - strength);
  const under = through * (dark ? 0.35 : 1) * Math.min(strength, 0.5);
  const grey = (dark ? 0 : 1) * under + (dark ? 0.16 : 0.92) * (1 - under);
  return area.map((v) => alpha * clamp(v) + (1 - alpha) * grey) as RGB;
};

const readsDark = (look: Look, dark: boolean): boolean => {
  let y = 0;
  for (const a of [0, 0.5, 1]) for (const b of [0, 0.5, 1]) y += luminance(colourAt(look, dark, a, b)) / 9;
  const black = contrast(y, 0), white = contrast(1, y);
  return dark ? !(white < 2 && black > white) : black < 3 && white > black;
};

// `appDark`: Ardia itself is dark. `follows`: spaces follow that instead of their own light or dark choice.
export function spaceLook(theme: SpaceTheme, appDark: boolean, follows: boolean): { dark: boolean; tint: [RGB, RGB]; sidebarDark: boolean } {
  const asked = follows || (theme.mode !== "dark" && theme.mode !== "light") ? appDark : theme.mode === "dark";
  let look: Look = asked && theme.dark ? theme.dark : theme;
  if (follows && asked && theme.mode !== "dark" && !theme.dark && !readsDark(look, true)) {
    look = { ...look, stops: look.stops.map(({ color: c }) => ({ color: { ...c, r: c.r * 0.4, g: c.g * 0.4, b: c.b * 0.4 } })) };
  }
  const dark = readsDark(look, asked);
  const round = (c: RGB) => c.map((v) => Math.round(clamp(v) * 255) / 255) as RGB;
  const tint: [RGB, RGB] = [round(colourAt(look, dark, 0, 0)), round(colourAt(look, dark, 1, 1))];
  const worst = (ink: number) => Math.min(...tint.map((c) => contrast(ink, luminance(c))));
  const own = worst(dark ? 1 : 0), other = worst(dark ? 0 : 1);
  return { dark, tint, sidebarDark: own >= 4.5 || other <= own ? dark : !dark };
}
