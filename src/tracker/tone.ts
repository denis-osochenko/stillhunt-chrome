import type { CategoryDef, LabelDef } from "./types";
import { fold } from "./keys";
import { IN_PROGRESS } from "./categories";

export interface ToneColours {
  bg: string;
  ink: string;
  dot: string;
} // lower-case #rrggbb
export interface Tone {
  light: ToneColours;
  dark: ToneColours;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function parseHex(colour: string): [number, number, number] | null {
  const h = HEX.exec(colour.trim())?.[0].slice(1);
  if (!h) return null;
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const c = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** RGB (0-255) to HSL: h in degrees, s and l in percent. */
function toHsl(r: number, g: number, b: number): [number, number, number] {
  const [rn, gn, bn]: [number, number, number] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === rn
      ? (gn - bn) / d + (gn < bn ? 6 : 0)
      : max === gn
        ? (bn - rn) / d + 2
        : (rn - gn) / d + 4;
  return [h * 60, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100;
  const ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const p = ((((h % 360) + 360) % 360) / 60) % 6;
  const x = c * (1 - Math.abs((p % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (p < 1) [r, g] = [c, x];
  else if (p < 2) [r, g] = [x, c];
  else if (p < 3) [g, b] = [c, x];
  else if (p < 4) [g, b] = [x, c];
  else if (p < 5) [r, b] = [x, c];
  else [r, b] = [c, x];
  return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** Relative luminance of a #rrggbb colour (WCAG 2). */
function relativeLuminance(hex: string): number {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const x = relativeLuminance(a);
  const y = relativeLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Walk lightness from `start` towards `limit` in steps of 2 until `bg` reads at `floor`. */
function walkUntilReadable(
  h: number,
  s: number,
  bg: string,
  start: number,
  limit: number,
  floor: number,
): string {
  let l = start;
  let hex = hslToHex(h, s, l);
  const step = limit > start ? 2 : -2;
  while (contrastRatio(hex, bg) < floor && (step > 0 ? l < limit : l > limit)) {
    l += step;
    hex = hslToHex(h, s, l);
  }
  return hex;
}

/** Pill colours derived from a sheet colour; null for a missing or unreadable colour. */
export function toneFromColour(colour: string | null | undefined): Tone | null {
  if (!colour) return null;
  const rgb = parseHex(colour);
  if (!rgb) return null;
  const [h, s] = toHsl(rgb[0], rgb[1], rgb[2]);
  // Cap the input's own saturation, never raise it: pale and near-grey colours stay pale.
  const sat = (hi: number) => Math.min(hi, s);
  const lightBg = hslToHex(h, Math.min(s, 60), 91);
  const darkBg = hslToHex(h, Math.min(s, 35), 19);
  return {
    light: {
      bg: lightBg,
      ink: walkUntilReadable(h, sat(60), lightBg, 28, 5, 4.5),
      // A bright dot (yellow, green) can wash out on a pale bg: darken until readable.
      dot: walkUntilReadable(h, sat(70), lightBg, 42, 20, 2.5),
    },
    dark: {
      bg: darkBg,
      ink: walkUntilReadable(h, sat(55), darkBg, 86, 98, 4.5),
      dot: walkUntilReadable(h, sat(70), darkBg, 62, 90, 2.5),
    },
  };
}

/**
 * The category a label belongs to: its own when valid, else "In progress" when the
 * tracker has it (initial §5.4 fallback for unknown and uncategorised labels); else
 * undefined. Empty labels have none.
 */
export function labelCategory(
  labels: readonly LabelDef[],
  categories: readonly CategoryDef[],
  label: string,
): CategoryDef | undefined {
  const target = fold(label);
  if (!target) return undefined;
  const def = labels.find((d) => fold(d.label) === target);
  const own =
    def && def.category
      ? categories.find((c) => fold(c.name) === fold(def.category))
      : undefined;
  return own ?? categories.find((c) => fold(c.name) === fold(IN_PROGRESS));
}

/** The sheet colour of a label's category (with the In progress fallback); null when none or uncoloured. */
export function labelColour(
  labels: readonly LabelDef[],
  categories: readonly CategoryDef[],
  label: string,
): string | null {
  return labelCategory(labels, categories, label)?.color ?? null;
}

/** Key of a label in the page snapshot's `tones` map: the same folding labelColour matches by. */
export const toneKey = (label: string): string => fold(label);
