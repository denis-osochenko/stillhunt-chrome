/**
 * Colours of a workbook: the theme palette, indexed colours and tints (excel HLD §4).
 * Results are "#RRGGBB", or null when the colour is automatic, white or unknown.
 */
import {
  attr,
  childrenOf,
  descendants,
  isElement,
  type XmlElement,
} from "../container/xml";

/** The file's colour index order; the theme part lists dk1 and lt1 first. */
const THEME_ORDER = [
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

/** The default palette for indexed colours 0..63 (the BIFF palette). */
const INDEXED = [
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

/** The twelve theme colours as "#RRGGBB", in the order a colour's theme index uses. */
export function themeColors(theme: XmlElement | undefined): string[] {
  if (!theme) return [];
  const scheme = descendants(theme, "clrScheme")[0];
  if (!scheme) return [];
  return THEME_ORDER.map((name) => {
    const slot = childrenOf(scheme, name)[0];
    const value = slot?.children.find(isElement);
    const hex = value
      ? (attr(value, "lastClr") ?? attr(value, "val") ?? "")
      : "";
    return "#" + (/^[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : "000000");
  });
}

/** The colour a `color` element names (rgb, indexed or theme, with its tint), as "#RRGGBB". */
export function colorHex(
  color: XmlElement | undefined,
  theme: readonly string[],
): string | null {
  if (!color) return null;
  const tint = Number(attr(color, "tint") ?? "0") || 0;
  const rgb = attr(color, "rgb");
  if (rgb !== undefined) {
    if (!/^[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/.test(rgb)) return null;
    return withTint(rgb.slice(-6).toUpperCase(), tint);
  }
  const themeIndex = attr(color, "theme");
  if (themeIndex !== undefined) {
    const base = theme[Number(themeIndex)];
    return base === undefined ? null : withTint(base.slice(1), tint);
  }
  const indexed = attr(color, "indexed");
  if (indexed !== undefined) {
    // 64 and 65 are the system foreground and background: automatic.
    const base = INDEXED[Number(indexed)];
    return base === undefined ? null : withTint(base, tint);
  }
  return null;
}

/** Applies a tint to a "RRGGBB" colour through its HLS lightness (excel HLD §4). */
function withTint(hex: string, tint: number): string | null {
  if (tint === 0) return "#" + hex;
  const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l0 = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l0 > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  const l = tint < 0 ? l0 * (1 + tint) : l0 * (1 - tint) + tint;
  const [R, G, B] = hlsToRgb(h, l, s);
  return (
    "#" +
    [R, G, B]
      .map((v) =>
        Math.round(v * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
      .toUpperCase()
  );
}

function hlsToRgb(h: number, l: number, s: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hueToRgb(p, q, h + 1 / 3),
    hueToRgb(p, q, h),
    hueToRgb(p, q, h - 1 / 3),
  ];
}

function hueToRgb(p: number, q: number, t0: number): number {
  let t = t0;
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}
