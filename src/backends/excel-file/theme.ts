/**
 * Resolves theme and indexed colours to ARGB (HLD §6.1): a fill may name its
 * colour by theme slot or palette index instead of rgb, so reading one back
 * needs the workbook's colour scheme (`xl/theme/theme1.xml`) and the styles'
 * indexed palette.
 */
import { STYLES_PART, parsePart, type Xlsx } from "./xlsx";
import { attr, rootOf, type XmlElement } from "./xml";

const THEME_PART = "xl/theme/theme1.xml";

/** The colour scheme's slots, as theme1.xml lists them (ECMA-376 §20.1.6.2). */
const SCHEME = [
  "dk1",
  "lt1",
  "dk2",
  "lt2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;

/** True when an element carries the given local name, namespace prefix ignored. */
function namedLocal(el: XmlElement, name: string): boolean {
  return el.name === name || el.name.endsWith(`:${name}`);
}

/** The first descendant with the given local name, prefix ignored, or null. */
function localNamed(el: XmlElement, name: string): XmlElement | null {
  for (const child of el.children) {
    if (child.kind !== "element") continue;
    if (namedLocal(child, name)) return child;
    const deep = localNamed(child, name);
    if (deep !== null) return deep;
  }
  return null;
}

/**
 * The scheme slot a `theme` attribute names (ECMA-376 §18.8.33): 0 and 1 are
 * light 1 and dark 1 swapped, 2 and 3 light 2 and dark 2 swapped, and 4–11
 * are the accents, the hyperlink and the followed hyperlink in order.
 */
function slotOf(theme: number): number | null {
  if (theme === 0 || theme === 2) return theme + 1; // light 1, light 2
  if (theme === 1 || theme === 3) return theme - 1; // dark 1, dark 2
  return theme >= 4 && theme <= 11 ? theme : null;
}

/** A slot's colour as ARGB: its srgbClr's val or its sysClr's lastClr. */
function slotColor(el: XmlElement): string | null {
  const hex = (v: string | undefined): string | null =>
    v !== undefined && /^[0-9A-Fa-f]{6}$/.test(v)
      ? `FF${v.toUpperCase()}`
      : null;
  const srgb = localNamed(el, "srgbClr");
  const fromRgb = hex(srgb === null ? undefined : attr(srgb, "val"));
  if (fromRgb !== null) return fromRgb;
  const sys = localNamed(el, "sysClr");
  return hex(sys === null ? undefined : attr(sys, "lastClr"));
}

/** The workbook's colour scheme as 12 ARGB hexes, or null without one. */
function schemeColors(x: Xlsx): string[] | null {
  const nodes = parsePart(x, THEME_PART);
  const root = nodes === null ? null : rootOf(nodes);
  const scheme = root === null ? null : localNamed(root, "clrScheme");
  if (scheme === null) return null;
  const out: string[] = [];
  for (const slot of SCHEME) {
    const el = localNamed(scheme, slot);
    const color = el === null ? null : slotColor(el);
    if (color === null) return null; // a scheme with a hole resolves nothing
    out.push(color);
  }
  return out;
}

/** The styles' indexed palette (`<colors><indexedColors>`), or null without one. */
function indexedPalette(x: Xlsx): string[] | null {
  const nodes = parsePart(x, STYLES_PART);
  const root = nodes === null ? null : rootOf(nodes);
  if (root === null) return null;
  const colors = localNamed(root, "colors");
  const list = colors === null ? null : localNamed(colors, "indexedColors");
  if (list === null) return null;
  const entries: string[] = [];
  const walk = (el: XmlElement): void => {
    for (const child of el.children) {
      if (child.kind !== "element") continue;
      if (namedLocal(child, "rgbColor")) entries.push(attr(child, "rgb") ?? "");
      else walk(child);
    }
  };
  walk(list);
  return entries.length === 0 ? null : entries;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r
      ? (g - b) / d + (g < b ? 6 : 0)
      : max === g
        ? (b - r) / d + 2
        : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hueToRgb(p, q, h + 1 / 3),
    hueToRgb(p, q, h),
    hueToRgb(p, q, h - 1 / 3),
  ];
}

/**
 * Applies a tint (-1..1) to an ARGB colour by scaling its HSL lightness
 * (ECMA-376 §18.8.3): a negative tint darkens, a positive one lightens.
 */
function tinted(argb: string, tint: number): string {
  const factor = Math.max(-1, Math.min(1, tint));
  if (factor === 0) return argb;
  const [h, s, l] = rgbToHsl(
    parseInt(argb.slice(2, 4), 16) / 255,
    parseInt(argb.slice(4, 6), 16) / 255,
    parseInt(argb.slice(6, 8), 16) / 255,
  );
  const next = factor < 0 ? l * (1 + factor) : l * (1 - factor) + factor;
  const [nr, ng, nb] = hslToRgb(h, s, next);
  const byte = (v: number): string =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `FF${byte(nr)}${byte(ng)}${byte(nb)}`;
}

/**
 * The ARGB a colour element names — through its theme slot (with its tint) or
 * the indexed palette — or null when the file cannot resolve it. A plain `rgb`
 * colour resolves to itself.
 */
export function colourArgb(x: Xlsx, fg: XmlElement): string | null {
  const theme = attr(fg, "theme");
  if (theme !== undefined) {
    const slot = slotOf(Number(theme));
    const scheme = schemeColors(x);
    const argb = slot === null || scheme === null ? undefined : scheme[slot];
    if (argb === undefined) return null;
    const tint = attr(fg, "tint");
    return tinted(argb, tint === undefined ? 0 : Number(tint));
  }
  const indexed = attr(fg, "indexed");
  if (indexed !== undefined)
    return indexedPalette(x)?.[Number(indexed)] ?? null;
  return attr(fg, "rgb") ?? null;
}
