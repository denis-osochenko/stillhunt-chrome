/**
 * Colours of a workbook's styles: the theme palette (xl/theme/theme1.xml, or
 * Office's default when the part is absent), the standard indexed palette, and
 * the tint rule Excel applies to a theme colour (excel PRD §4.4).
 */
import {
  attr,
  childElement,
  elementChildren,
  type XmlDoc,
  type XmlElement,
} from "./xml";

/** Theme colours in the order a theme index names them: lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink. */
const THEME_SLOTS = [
  "lt1",
  "dk1",
  "lt2",
  "dk2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
];

/** Office's default colour scheme (Office 2013 to 2022), used when a file has no theme part. */
export const OFFICE_PALETTE: readonly string[] = [
  "FFFFFF",
  "000000",
  "E7E6E6",
  "44546A",
  "4472C4",
  "ED7D31",
  "A5A5A5",
  "FFC000",
  "5B9BD5",
  "70AD47",
  "0563C1",
  "954F72",
];

/** The standard indexed palette (index 64 and 65 are the system foreground and background: no colour). */
export const INDEXED_PALETTE: readonly string[] = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
];

/** Six hex digits of an ARGB or RGB value, uppercase; undefined when it is not one. */
export function rgbHex(rgb: string | undefined): string | undefined {
  if (rgb === undefined) return undefined;
  const h = rgb.slice(-6).toUpperCase();
  return /^[0-9A-F]{6}$/.test(h) ? h : undefined;
}

/** The theme palette of a theme part, in theme index order; Office's default for a missing or unreadable part. */
export function themePalette(theme: XmlDoc | undefined): readonly string[] {
  const scheme =
    theme === undefined
      ? undefined
      : childElement(
          childElement(theme.root, "themeElements") ?? theme.root,
          "clrScheme",
        );
  if (scheme === undefined) return OFFICE_PALETTE;
  const bySlot = new Map<string, string | undefined>();
  for (const slot of elementChildren(scheme)) {
    const colour = elementChildren(slot)[0];
    const hex =
      colour === undefined
        ? undefined
        : rgbHex(attr(colour, "val") ?? attr(colour, "lastClr"));
    bySlot.set(slot.name.replace(/^.*:/, ""), hex);
  }
  return THEME_SLOTS.map(
    (name, i) => bySlot.get(name) ?? OFFICE_PALETTE[i] ?? "000000",
  );
}

/** Excel's tint: lighter for a positive tint, darker for a negative one, in the lightness of HLS. */
export function applyTint(hex: string, tint: number): string {
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let l = (max + min) / 2;
  let s = 0;
  let h = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  const parts =
    s === 0 ? [l, l, l] : [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
  return parts
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, "0")
        .toUpperCase(),
    )
    .join("");
}

/**
 * The six hex digits of a colour element (`rgb`, `theme` with `tint`, or `indexed`); undefined for no colour,
 * an unknown index, or a system colour.
 */
export function colourOf(
  color: XmlElement,
  palette: readonly string[],
): string | undefined {
  const rgb = rgbHex(attr(color, "rgb"));
  if (rgb !== undefined) return rgb;
  const theme = attr(color, "theme");
  if (theme !== undefined) {
    const base = palette[Number(theme)];
    if (base === undefined) return undefined;
    const tint = Number(attr(color, "tint") ?? 0);
    return tint === 0 ? base : applyTint(base, tint);
  }
  const indexed = attr(color, "indexed");
  if (indexed !== undefined) return INDEXED_PALETTE[Number(indexed)];
  return undefined;
}
