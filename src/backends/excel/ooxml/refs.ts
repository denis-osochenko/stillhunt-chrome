/** A1 addresses, areas and `sqref` lists. Rows and columns count from 1. */
export const MAX_ROW = 1_048_576;
export const MAX_COL = 16_384;

export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export function columnLetters(col: number): string {
  let out = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

export function columnNumber(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++)
    n = n * 26 + (letters.charCodeAt(i) & 31);
  return n;
}

export const cellRef = (row: number, col: number): string =>
  columnLetters(col) + row;

/** Row and column of `B12` or `$B$12`; null for anything else. */
export function parseCell(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref.trim());
  if (m === null) return null;
  return { row: Number(m[2]), col: columnNumber(m[1] as string) };
}

/** `B2`, `B2:C9`, `B:C` or `2:9`; null for anything else. */
export function parseArea(ref: string): Area | null {
  const [a = "", b = a, more] = ref.trim().split(":");
  if (more !== undefined) return null;
  const one = parseCell(a);
  const two = parseCell(b);
  if (one && two)
    return {
      top: Math.min(one.row, two.row),
      left: Math.min(one.col, two.col),
      bottom: Math.max(one.row, two.row),
      right: Math.max(one.col, two.col),
    };
  if (!ref.includes(":")) return null;
  if (/^\$?[A-Za-z]{1,3}$/.test(a) && /^\$?[A-Za-z]{1,3}$/.test(b)) {
    const cols = [a, b].map((c) => columnNumber(c.replace("$", "")));
    return {
      top: 1,
      left: Math.min(...cols),
      bottom: MAX_ROW,
      right: Math.max(...cols),
    };
  }
  if (/^\$?\d{1,7}$/.test(a) && /^\$?\d{1,7}$/.test(b)) {
    const rows = [a, b].map((r) => Number(r.replace("$", "")));
    return {
      top: Math.min(...rows),
      left: 1,
      bottom: Math.max(...rows),
      right: MAX_COL,
    };
  }
  return null;
}

/** As the format writes areas in attributes: whole columns by their first and last cell. */
export function printArea(a: Area): string {
  const first = cellRef(a.top, a.left);
  return a.top === a.bottom && a.left === a.right
    ? first
    : `${first}:${cellRef(a.bottom, a.right)}`;
}

/** The areas of a list separated by spaces; null when one is not an area. */
export function parseSqref(text: string): Area[] | null {
  const out: Area[] = [];
  for (const part of text.trim().split(/\s+/)) {
    const a = parseArea(part);
    if (a === null) return null;
    out.push(a);
  }
  return out;
}

export const printSqref = (areas: readonly Area[]): string =>
  areas.map(printArea).join(" ");

export const intersects = (a: Area, b: Area): boolean =>
  a.top <= b.bottom &&
  b.top <= a.bottom &&
  a.left <= b.right &&
  b.left <= a.right;

/** The parts of `a` outside `b`: up to four areas. */
export function without(a: Area, b: Area): Area[] {
  if (!intersects(a, b)) return [a];
  const out: Area[] = [];
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  if (a.top < top) out.push({ ...a, bottom: top - 1 });
  if (a.left < b.left) out.push({ ...a, top, bottom, right: b.left - 1 });
  if (a.right > b.right) out.push({ ...a, top, bottom, left: b.right + 1 });
  if (a.bottom > bottom) out.push({ ...a, top: bottom + 1 });
  return out;
}
