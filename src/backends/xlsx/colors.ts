// What colour a style's fill shows: direct, theme or palette colours, with their tint.
import type { XlsxPackage } from "./package";
import {
  attr,
  child,
  childrenOf,
  isElement,
  localName,
  type XmlElement,
} from "./xml";

/** The palette of `indexed` colours 8 to 63 (0 to 7 repeat 8 to 15). */
const PALETTE =
  "000000FFFFFFFF000000FF000000FFFFFF00FF00FF00FFFF800000008000000080808000800080008080C0C0C08080809999FF993366FFFFCCCCFFFF660066FF80800066CCCCCCFF000080FF00FFFFFF0000FFFF8000808000000080800000FF00CCFFCCFFFFCCFFCCFFFF9999CCFFFF99CCCC99FFFFCC993366FF33CCCC99CC00FFCC00FF9900FF6600666699969696003366339966003300333300993300993366333399333333";

const paletteColor = (i: number): string | null => {
  const at = (i < 8 ? i : i - 8) * 6;
  const hex = PALETTE.slice(at, at + 6);
  return hex.length === 6 ? hex : null;
};

/** The theme's colours as `theme` attributes number them: light and dark change places in the first two pairs. */
export function themeColors(pkg: XlsxPackage, workbookPart: string): string[] {
  const part = pkg.rels(workbookPart).find((r) => r.type === "theme")?.target;
  const root = part === undefined ? undefined : pkg.xml(part)?.root;
  const elements = root && child(root, "themeElements");
  const scheme = elements && child(elements, "clrScheme");
  if (!scheme) return [];
  const all = scheme.children.filter(isElement).map((slot) => {
    const c = slot.children.find(isElement);
    if (c === undefined) return "000000";
    return (
      (localName(c.name) === "sysClr" ? attr(c, "lastClr") : attr(c, "val")) ??
      "000000"
    );
  });
  const [dk1 = "000000", lt1 = "FFFFFF", dk2 = "", lt2 = "", ...rest] = all;
  return [lt1, dk1, lt2, dk2, ...rest];
}

/** Lightens (tint above 0) or darkens a colour as Excel does: by its HSL lightness. */
export function withTint(hex: string, tint: number): string {
  if (tint === 0) return hex;
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  const lit = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const channel = (n: number): string => {
    const k = (n + h * 2) % 12;
    const a = s * Math.min(lit, 1 - lit);
    const v = lit - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  };
  return channel(0) + channel(8) + channel(4);
}

/** A colour element as "RRGGBB"; null when it names no colour. */
export function colorHex(
  el: XmlElement | undefined,
  theme: readonly string[],
  custom: readonly string[],
): string | null {
  if (el === undefined) return null;
  const rgb = attr(el, "rgb");
  const themed = attr(el, "theme");
  const indexed = attr(el, "indexed");
  let hex: string | null = null;
  if (rgb !== undefined) hex = rgb.slice(-6).toUpperCase();
  else if (themed !== undefined) hex = theme[Number(themed)] ?? null;
  else if (indexed !== undefined)
    hex = custom[Number(indexed)] ?? paletteColor(Number(indexed));
  if (hex === null || !/^[0-9A-Fa-f]{6}$/.test(hex)) return null;
  const tint = Number(attr(el, "tint") ?? "0");
  return withTint(hex.toUpperCase(), Number.isFinite(tint) ? tint : 0);
}

/** The workbook's own palette, when it replaces the standard one. */
export function customPalette(styles: XmlElement): string[] {
  const colors = child(styles, "colors");
  const indexed = colors && child(colors, "indexedColors");
  return indexed
    ? childrenOf(indexed, "rgbColor").map((c) =>
        (attr(c, "rgb") ?? "").slice(-6).toUpperCase(),
      )
    : [];
}
