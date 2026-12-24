/** Theme, tint and indexed colours to `#RRGGBB` (excel LLD §4.4). */
import {
  attr,
  child,
  elements,
  walk,
  type XmlDocument,
  type XmlElement,
} from "./xml";

/** Theme colour slots in the order `theme="n"` counts them. */
const SLOTS = [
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
const OFFICE = [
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
// The default palette behind `indexed="n"`; 64 and 65 are the system colours.
const INDEXED = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "800000 008000 000080 808000 800080 008080 C0C0C0 808080 " +
  "9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF " +
  "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF " +
  "00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 " +
  "3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 " +
  "003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");

export function themeColors(theme: XmlDocument | undefined): string[] {
  if (theme === undefined) return OFFICE;
  let scheme: XmlElement | undefined;
  for (const el of walk(theme.root))
    if (el.local === "clrScheme") {
      scheme = el;
      break;
    }
  return SLOTS.map((slot, i) => {
    const colour = scheme ? elements(child(scheme, slot) ?? scheme)[0] : null;
    const hex = colour
      ? (attr(colour, colour.local === "sysClr" ? "lastClr" : "val") ?? "")
      : "";
    return /^[0-9a-fA-F]{6}$/.test(hex)
      ? hex.toUpperCase()
      : (OFFICE[i] as string);
  });
}

/** Lightens (tint > 0) or darkens the colour's luminance, as the format defines it. */
export function applyTint(rgb: string, tint: number): string {
  if (tint === 0) return rgb;
  const [r, g, b] = [0, 2, 4].map(
    (at) => parseInt(rgb.slice(at, at + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = l - c / 2;
  const sector = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.floor(h) % 6] as number[];
  return sector
    .map((v) =>
      Math.min(255, Math.max(0, Math.round((v + m) * 255)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

/** `#RRGGBB` of a `<fgColor>`-like element; null when it names no colour. */
export function resolveColour(
  el: XmlElement | undefined,
  theme: readonly string[],
): string | null {
  if (el === undefined) return null;
  const rgb = attr(el, "rgb");
  const themed = attr(el, "theme");
  const indexed = attr(el, "indexed");
  let hex: string | undefined;
  if (rgb !== undefined) hex = rgb.slice(-6).toUpperCase();
  else if (themed !== undefined) hex = theme[Number(themed)];
  else if (indexed !== undefined) hex = INDEXED[Number(indexed)];
  if (hex === undefined || !/^[0-9A-F]{6}$/.test(hex)) return null;
  return `#${applyTint(hex, Number(attr(el, "tint") ?? 0))}`;
}
