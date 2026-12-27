/** Colours of an Excel workbook: direct, of the theme, or of the legacy palette (ECMA-376 §18.8). */
export interface ColourRef {
  rgb?: string;
  theme?: number;
  indexed?: number;
  tint?: number;
}

/** The Office theme colours in the order of the `theme` attribute: 0 light1, 1 dark1, 2 light2, 3 dark2, 4-9 accents 1-6, 10 link, 11 followed link. */
export const DEFAULT_THEME: readonly string[] = [
  "#FFFFFF",
  "#000000",
  "#E7E6E6",
  "#44546A",
  "#4472C4",
  "#ED7D31",
  "#A5A5A5",
  "#FFC000",
  "#5B9BD5",
  "#70AD47",
  "#0563C1",
  "#954F72",
];

/** The 64 colours of the legacy palette (indexes 0-63). */
export const INDEXED: readonly string[] = [
  "#000000",
  "#FFFFFF",
  "#FF0000",
  "#00FF00",
  "#0000FF",
  "#FFFF00",
  "#FF00FF",
  "#00FFFF",
  "#000000",
  "#FFFFFF",
  "#FF0000",
  "#00FF00",
  "#0000FF",
  "#FFFF00",
  "#FF00FF",
  "#00FFFF",
  "#800000",
  "#008000",
  "#000080",
  "#808000",
  "#800080",
  "#008080",
  "#C0C0C0",
  "#808080",
  "#9999FF",
  "#993366",
  "#FFFFCC",
  "#CCFFFF",
  "#660066",
  "#FF8080",
  "#0066CC",
  "#CCCCFF",
  "#000080",
  "#FF00FF",
  "#FFFF00",
  "#00FFFF",
  "#800080",
  "#800000",
  "#008080",
  "#0000FF",
  "#00CCFF",
  "#CCFFFF",
  "#CCFFCC",
  "#FFFF99",
  "#99CCFF",
  "#FF99CC",
  "#CC99FF",
  "#FFCC99",
  "#3366FF",
  "#33CCCC",
  "#99CC00",
  "#FFCC00",
  "#FF9900",
  "#FF6600",
  "#666699",
  "#969696",
  "#003366",
  "#339966",
  "#003300",
  "#333300",
  "#993300",
  "#993366",
  "#333399",
  "#333333",
];

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function toHexChannel(value: number): string {
  const clamped = clamp(Math.round(value), 0, 255);
  return clamped.toString(16).padStart(2, "0").toUpperCase();
}

function rgbToHls(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hueChannel(p: number, q: number, t: number): number {
  let x = t;
  if (x < 0) x += 1;
  else if (x > 1) x -= 1;
  if (x < 1 / 6) return p + (q - p) * 6 * x;
  if (x < 1 / 2) return q;
  if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
  return p;
}

function hlsToRgb(h: number, s: number, l: number): [number, number, number] {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hueChannel(p, q, h + 1 / 3) * 255,
    hueChannel(p, q, h) * 255,
    hueChannel(p, q, h - 1 / 3) * 255,
  ];
}

/** Excel's tint: in HLS space, tint < 0: L = L * (1 + tint); tint > 0: L = L * (1 - tint) + tint (L in 0..1). Returns "#RRGGBB" in upper case. */
export function applyTint(hex: string, tint: number): string {
  const bare = hex.startsWith("#") ? hex.slice(1) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(bare)) {
    throw new Error(`applyTint: not an "#RRGGBB" colour: ${hex}`);
  }
  const t = Number.isFinite(tint) ? clamp(tint, -1, 1) : 0;
  if (t === 0) return `#${bare.toUpperCase()}`;
  const [h, s, l] = rgbToHls(
    Number.parseInt(bare.slice(0, 2), 16),
    Number.parseInt(bare.slice(2, 4), 16),
    Number.parseInt(bare.slice(4, 6), 16),
  );
  const lightness = t < 0 ? l * (1 + t) : l * (1 - t) + t;
  const [r, g, b] = hlsToRgb(h, s, clamp(lightness, 0, 1));
  return `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`;
}

/** `RRGGBB` or `AARRGGBB`, with or without `#`, as "#RRGGBB"; null for anything else. */
function normal(hex: string | undefined): string | null {
  const m = /^#?(?:[\da-f]{2})?([\da-f]{6})$/i.exec(hex ?? "");
  return m === null ? null : `#${(m[1] as string).toUpperCase()}`;
}

/** "#RRGGBB" in upper case, or null when the reference names no colour. */
export function resolveColour(
  c: ColourRef,
  theme: readonly string[] = DEFAULT_THEME,
): string | null {
  const hex =
    normal(c.rgb) ??
    (c.theme !== undefined
      ? normal(theme[c.theme])
      : c.indexed !== undefined
        ? normal(INDEXED[c.indexed])
        : null);
  return hex === null || c.tint === undefined ? hex : applyTint(hex, c.tint);
}
