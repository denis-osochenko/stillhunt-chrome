/** Colours of a workbook as `#RRGGBB` (excel LLD §4.4). */
import type { El } from "./xml";

const hex2 = (n: number): string =>
  Math.min(255, Math.max(0, Math.round(n)))
    .toString(16)
    .padStart(2, "0");

/** The palette of `indexed` 0–63; 0–7 repeat 8–15. */
const STANDARD = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "800000 008000 000080 808000 800080 008080 C0C0C0 808080 " +
  "9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF " +
  "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF " +
  "00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 " +
  "3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 " +
  "003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");
const PALETTE = [...STANDARD.slice(0, 8), ...STANDARD];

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

/** `RRGGBB` out of `AARRGGBB` or `RRGGBB`; the alpha is not used. */
function rgbOf(v: string | undefined): string | null {
  const m = /^(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(v?.trim() ?? "");
  return m ? (m[1] as string).toUpperCase() : null;
}

/** The theme's colours in the order `theme="n"` counts them. */
export function themeColors(theme: El | undefined): (string | null)[] {
  const scheme = theme?.child("themeElements")?.child("clrScheme");
  return THEME_ORDER.map((name) => {
    const c = scheme?.child(name)?.children[0];
    return rgbOf(c?.name === "sysClr" ? c.attr("lastClr") : c?.attr("val"));
  });
}

/** Lightness moved towards white (above 0) or black, in HLS as Excel does. */
export function tinted(rgb: string, tint: number): string {
  if (tint === 0) return rgb;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(rgb.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const next = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const d = max - min;
  const s = d === 0 ? 0 : d / (l > 0.5 ? 2 - max - min : max + min);
  const q = next < 0.5 ? next * (1 + s) : next + s - next * s;
  const p = 2 * next - q;
  const channel = (c: number): number => {
    if (d === 0) return next * 255;
    // The channel's place between the smallest and the largest stays; the ends move.
    const at = (c / 255 - min) / d;
    return (p + (q - p) * at) * 255;
  };
  return [r, g, b]
    .map((c) => hex2(channel(c)))
    .join("")
    .toUpperCase();
}

/** `#RRGGBB` of a colour element, or null for none or "automatic". */
export function resolveColor(
  el: El | undefined,
  theme: readonly (string | null)[],
  palette: readonly string[] | null,
): string | null {
  if (el === undefined) return null;
  const tint = Number(el.attr("tint") ?? 0) || 0;
  let rgb = rgbOf(el.attr("rgb"));
  const indexed = el.attr("indexed");
  const themed = el.attr("theme");
  if (rgb === null && themed !== undefined) rgb = theme[Number(themed)] ?? null;
  if (rgb === null && indexed !== undefined)
    rgb = rgbOf(palette?.[Number(indexed)] ?? PALETTE[Number(indexed)]);
  return rgb === null ? null : `#${tinted(rgb, tint)}`;
}
