/** Fill colours of a workbook as `#RRGGBB`: plain, theme and indexed ones. */
import type { XmlElement } from "./xml";

// The palette of indexed colours 0-63 (ECMA-376 18.8.27); 0-7 repeat 8-15.
const BASIC = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF";
const INDEXED = (
  `${BASIC} ${BASIC} ` +
  "800000 008000 000080 808000 800080 008080 C0C0C0 808080 " +
  "9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF " +
  "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF " +
  "00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 " +
  "3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 " +
  "003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");

/** Theme colour slots by the index a cell uses: light and dark pairs are swapped against the file's order. */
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

const HEX = /^[0-9A-Fa-f]{6}$/;

/** The theme's colours in slot order; a slot that cannot be read is "". */
export function themeColors(theme: XmlElement | undefined): string[] {
  const [scheme] = theme === undefined ? [] : theme.descendants("clrScheme");
  return THEME_SLOTS.map((slot) => {
    const el = scheme?.elements().find((e) => e.local === slot);
    const color = el?.elements()[0];
    const hex = color?.get(color.local === "sysClr" ? "lastClr" : "val") ?? "";
    return HEX.test(hex) ? hex.toUpperCase() : "";
  });
}

/** Excel's tint: the lightness moves towards white (positive) or black (negative). */
export function applyTint(hex: string, tint: number): string {
  if (tint === 0) return hex;
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const [r, g, b] = rgb;
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (l > 0.5 ? 2 - max - min : max + min);
  let h = 0;
  if (d !== 0)
    h =
      max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  l = tint < 0 ? l * (1 + tint) : l + (1 - l) * tint;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs((h % 2) - 1));
  const m = l - chroma / 2;
  const parts = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][Math.floor(h) % 6] as number[];
  return parts
    .map((v) =>
      Math.min(255, Math.max(0, Math.round((v + m) * 255)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

/** `#RRGGBB` of a colour element (`rgb`, `theme` or `indexed`), or null when it names none. */
export function colorHex(
  color: XmlElement | undefined,
  theme: readonly string[],
): string | null {
  if (color === undefined) return null;
  const rgb = color.get("rgb");
  let hex: string | undefined;
  if (rgb !== undefined) hex = rgb.slice(-6);
  else if (color.int("theme") !== undefined)
    hex = theme[color.int("theme") as number];
  else if (color.int("indexed") !== undefined)
    hex = INDEXED[color.int("indexed") as number];
  if (hex === undefined || !HEX.test(hex)) return null;
  const tint = Number(color.get("tint") ?? 0);
  return `#${applyTint(hex.toUpperCase(), Number.isFinite(tint) ? tint : 0)}`;
}
