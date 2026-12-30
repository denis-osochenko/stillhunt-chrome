/**
 * Random small workbooks and a judge of what their formulas read, written without the
 * extension's own reference code.
 */
import { esc, type BookValue } from "./make-book";

export const ROWS = 8;
/** Formulas are written over the first three; the others are reached by shifting. */
export const COLS = "ABCDEFGH";

/** A repeatable stream of whole numbers below `n`. */
export function dice(seed: number): (n: number) => number {
  let s = seed * 2654435761 + 1;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 16) % n;
  };
}

type Roll = (n: number) => number;

function cell(roll: Roll, rows: number): string {
  const d = (): string => (roll(2) ? "$" : "");
  return `${d()}${COLS[roll(3)]}${d()}${1 + roll(rows)}`;
}

/** Two or three references and ranges; `tab` in front of each. */
export function formula(roll: Roll, tab: string): string {
  return Array.from({ length: 1 + roll(3) }, () => {
    const range = roll(3) === 0 ? `:${cell(roll, ROWS)}` : "";
    return `${tab}${cell(roll, ROWS)}${range}`;
  }).join("+");
}

export interface Shared {
  top: number;
  bottom: number;
  /** Written for the cell in row `top`. */
  f: string;
}

/** A conditional formatting block: areas of one column each, and its rules. */
export interface Block {
  areas: { col: number; top: number; bottom: number }[];
  /** Written for the top row and the leftmost column of all areas. */
  rules: { id: number; f: string }[];
}

export interface Sample {
  /** Formulas by address, on the tab of the line and on the other one. */
  data: Map<string, string>;
  side: Map<string, string>;
  /** One shared formula, down column C of the tab. */
  shared: Shared | null;
  blocks: Block[];
}

export function sample(seed: number): Sample {
  const roll = dice(seed);
  const span = (): { top: number; bottom: number } => {
    const top = 1 + roll(ROWS);
    return { top, bottom: top + roll(ROWS - top + 1) };
  };
  const shared = roll(2) ? { ...span(), f: formula(roll, "") } : null;
  const data = new Map<string, string>();
  const side = new Map<string, string>();
  for (let r = 1; r <= ROWS; r++) {
    if (roll(2)) data.set(`B${r}`, formula(roll, ""));
    if (roll(2)) side.set(`A${r}`, formula(roll, "Data!"));
  }
  let id = 0;
  const blocks = Array.from({ length: roll(3) }, () => {
    // One column for each area, so that no cell is in two.
    const cols = [0, 1, 2].filter(() => roll(2));
    return {
      areas: (cols.length ? cols : [roll(3)]).map((col) => ({
        col,
        ...span(),
      })),
      rules: Array.from({ length: 1 + roll(3) }, () => ({
        id: id++,
        f: formula(roll, ""),
      })),
    };
  });
  return { data, side, shared, blocks };
}

/** The rows of the tab of the line, with their formulas. */
export function dataRows(s: Sample): BookValue[][] {
  return Array.from({ length: ROWS }, (_, i) => {
    const r = i + 1;
    const b = s.data.get(`B${r}`);
    const sh = s.shared;
    const c =
      sh && r >= sh.top && r <= sh.bottom
        ? {
            f:
              r === sh.top
                ? `<f t="shared" ref="C${sh.top}:C${sh.bottom}" si="0">${esc(sh.f)}</f>`
                : `<f t="shared" si="0"/>`,
          }
        : "c";
    return ["a", b === undefined ? "b" : { f: b, v: 1 }, c];
  });
}

export const sideRows = (s: Sample): BookValue[][] =>
  Array.from({ length: ROWS }, (_, i) => {
    const f = s.side.get(`A${i + 1}`);
    return [f === undefined ? "a" : { f, v: 1 }];
  });

/** Each rule is marked with its number, which stays with it through a split. */
export const rulesXml = (s: Sample): string =>
  s.blocks
    .map((b) => {
      const sqref = b.areas
        .map((a) => `${COLS[a.col]}${a.top}:${COLS[a.col]}${a.bottom}`)
        .join(" ");
      const rules = b.rules
        .map(
          (r) =>
            `<cfRule type="expression" priority="${r.id + 1}" data-rule="${r.id}"><formula>${r.f}</formula></cfRule>`,
        )
        .join("");
      return `<conditionalFormatting sqref="${sqref}">${rules}</conditionalFormatting>`;
    })
    .join("");

const REF =
  /(?:(Data)!)?(?:#REF!|(\$?)([A-H])(\$?)(\d+)(?::(\$?)([A-H])(\$?)(\d+))?)/g;

/**
 * What each reference of a formula reads from a cell `down` rows below and `right` columns
 * beside the one it is written for: the cells, named by `id` of their row, or "#REF!" when none
 * is left.
 */
export function reads(
  f: string,
  down: number,
  id: (row: number) => number | null,
  right = 0,
): string[] {
  return [...f.matchAll(REF)].map((m) => {
    if (m[3] === undefined) return "#REF!";
    const row = (abs: string, n: string): number =>
      Number(n) + (abs ? 0 : down);
    const a = row(m[4] as string, m[5] as string);
    const b = m[9] === undefined ? a : row(m[8] as string, m[9]);
    const col = (abs: string, letter: string): number =>
      COLS.indexOf(letter) + (abs ? 0 : right);
    const one = col(m[2] as string, m[3]);
    const two = m[7] === undefined ? one : col(m[6] as string, m[7]);
    const cols = [one, two].sort((x, y) => x - y);
    const out: string[] = [];
    for (let r = Math.min(a, b); r <= Math.max(a, b); r++) {
      const was = id(r);
      if (was === null) continue;
      for (let c = cols[0] as number; c <= (cols[1] as number); c++)
        out.push(`${COLS[c]}${was}`);
    }
    return out.length === 0 ? "#REF!" : out.join(",");
  });
}
