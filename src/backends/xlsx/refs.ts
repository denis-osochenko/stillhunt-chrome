/**
 * A1 references and the row mapping used when rows of the tracker tab move
 * (sorted, or a new row inserted at the top). A reference keeps pointing at
 * the same job: a single cell follows its row; a range follows its rows only
 * when they stay one block of the same jobs, otherwise the file is refused
 * (excel PRD §5, §4.4).
 */
import { fold } from "@/tracker/keys";

/** The last row of a worksheet. */
export const MAX_ROW = 1048576;

/** Raised when a reference cannot be kept right; `what` names it for the user. */
export class UnsafeRows extends Error {
  readonly what: string;
  constructor(what: string) {
    super(what);
    this.name = "UnsafeRows";
    this.what = what;
  }
}

/** "A" for 0, "Z" for 25, "AA" for 26. */
export function colLetters(col0: number): string {
  let n = col0 + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** 0-based column of letters ("A" is 0). */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export interface CellRef {
  /** 0-based column. */
  col: number;
  /** 1-based row. */
  row: number;
  colAbs: boolean;
  rowAbs: boolean;
}

const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/;

export function parseCell(s: string): CellRef | null {
  const m = CELL.exec(s);
  if (m === null) return null;
  return {
    col: colIndex(m[2] as string),
    row: Number(m[4]),
    colAbs: m[1] === "$",
    rowAbs: m[3] === "$",
  };
}

export function formatCell(c: CellRef): string {
  return `${c.colAbs ? "$" : ""}${colLetters(c.col)}${c.rowAbs ? "$" : ""}${c.row}`;
}

/** The plain address of a cell, for example "B7". */
export function address(col0: number, row1: number): string {
  return `${colLetters(col0)}${row1}`;
}

/**
 * Old row numbers to new ones. `origin[i]` is the 0-based index, in the
 * document as read, of the row now at index i (null for a new row); rows
 * beyond the old data keep their place, moved only by the net number of
 * rows added above them.
 */
export class RowMap {
  /** toNew[old] = new 1-based row, for old 1-based rows 1..oldCount. */
  private readonly toNew: number[];
  private readonly oldCount: number;
  private readonly delta: number;

  private constructor(oldCount: number, toNew: number[], delta: number) {
    this.oldCount = oldCount;
    this.toNew = toNew;
    this.delta = delta;
  }

  static identity(oldCount: number): RowMap {
    const toNew = [0];
    for (let r = 1; r <= oldCount; r++) toNew.push(r);
    return new RowMap(oldCount, toNew, 0);
  }

  static fromOrigin(
    origin: readonly (number | null)[],
    oldCount: number,
  ): RowMap {
    const toNew: number[] = new Array<number>(oldCount + 1).fill(0);
    origin.forEach((o, i) => {
      if (o !== null) toNew[o + 1] = i + 1;
    });
    return new RowMap(oldCount, toNew, origin.length - oldCount);
  }

  /** True when some row of the old data has a different number now. */
  get moved(): boolean {
    if (this.delta !== 0) return true;
    for (let r = 1; r <= this.oldCount; r++)
      if (this.toNew[r] !== r) return true;
    return false;
  }

  /** The new number of the row that was `old`. */
  row(old: number): number {
    if (old < 1) return old;
    if (old > this.oldCount)
      return Math.min(MAX_ROW, Math.max(1, old + this.delta));
    const n = this.toNew[old];
    if (n === undefined || n === 0)
      throw new UnsafeRows("a reference to a row that was removed");
    return n;
  }

  /**
   * The new [first, last] of the old rows first..last. Safe only when the
   * rows of the range are exactly the rows lying between their new positions
   * (new rows inserted inside a block are then part of it); otherwise throws.
   */
  range(first: number, last: number): [number, number] {
    const lo = Math.max(1, Math.min(first, last));
    const hi = Math.min(MAX_ROW, Math.max(first, last));
    const knownLo = lo;
    const knownHi = Math.min(hi, this.oldCount);
    const tailLo = Math.max(lo, this.oldCount + 1);
    const tailHi = hi;
    let a = Infinity;
    let b = -Infinity;
    for (let r = knownLo; r <= knownHi; r++) {
      const p = this.row(r);
      a = Math.min(a, p);
      b = Math.max(b, p);
    }
    if (tailLo <= tailHi) {
      a = Math.min(a, tailLo + this.delta);
      b = Math.max(b, tailHi + this.delta);
    }
    if (a === Infinity) return [first, last];
    // A range that runs past the data rows (above the first or below the last) covers the whole table,
    // including a job added anywhere in it: it runs from its first row to the table's last row. A range
    // exactly over the data rows maps like any other.
    if (lo < 2 || hi > this.oldCount) {
      a = Math.min(a, lo);
      b = Math.max(b, this.oldCount + this.delta);
    }
    let inside = 0;
    for (let r = 1; r <= this.oldCount; r++) {
      const p = this.toNew[r] as number;
      if (p >= a && p <= b) inside++;
    }
    // Old rows past the data: their positions are oldCount+1+delta .. MAX_ROW+delta.
    const tailFirst = this.oldCount + 1 + this.delta;
    const tailLast = MAX_ROW + this.delta;
    if (tailFirst <= tailLast) {
      inside += Math.max(0, Math.min(b, tailLast) - Math.max(a, tailFirst) + 1);
    }
    const inRange =
      Math.max(0, knownHi - knownLo + 1) + Math.max(0, tailHi - tailLo + 1);
    if (inside !== inRange)
      throw new UnsafeRows("a range that refers to rows that move");
    return [Math.max(1, a), Math.min(MAX_ROW, b)];
  }
}

/** Builds the RowMap of a document: `origin` as in `RowMap.fromOrigin`, or identity when absent. */
export function rowMapOf(
  origin: readonly (number | null)[] | undefined,
  oldCount: number,
): RowMap {
  return origin === undefined
    ? RowMap.identity(oldCount)
    : RowMap.fromOrigin(origin, oldCount);
}

const SHEET_QUOTED = /'((?:[^']|'')+)'!/y;
/** An unquoted sheet name: Excel leaves quotes off names of letters of any alphabet, digits, underscores and periods. */
const SHEET_BARE = /([\p{L}_][\p{L}\p{N}_.]*)!/uy;
const REF =
  /\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|\$?\d+:\$?\d+|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}/y;
const IDENT_CHAR = /[\p{L}\p{N}_.$']/u;
const AFTER_REF = /[\p{L}\p{N}_(!.]/u;

/**
 * Calls `visit(sheet, ref)` for every cell or range reference of a formula
 * (`sheet` is the unquoted sheet name or undefined), and returns the formula
 * with each reference replaced by the visitor's result. String literals,
 * function names and names are left alone.
 */
export function rewriteFormula(
  text: string,
  visit: (sheet: string | undefined, ref: string) => string,
): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i] as string;
    if (ch === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '"') {
          if (text[j + 1] === '"') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const prev = i > 0 ? (text[i - 1] as string) : "";
    if (prev !== "" && IDENT_CHAR.test(prev)) {
      out += ch;
      i++;
      continue;
    }
    let sheet: string | undefined;
    let start = i;
    if (ch === "'") {
      SHEET_QUOTED.lastIndex = i;
      const m = SHEET_QUOTED.exec(text);
      if (m !== null) {
        sheet = (m[1] as string).replace(/''/g, "'");
        start = SHEET_QUOTED.lastIndex;
      }
    } else if (/[\p{L}_]/u.test(ch)) {
      SHEET_BARE.lastIndex = i;
      const m = SHEET_BARE.exec(text);
      if (m !== null) {
        sheet = m[1] as string;
        start = SHEET_BARE.lastIndex;
      }
    }
    REF.lastIndex = start;
    const r = REF.exec(text);
    if (r !== null && REF.lastIndex > start) {
      const end = REF.lastIndex;
      const after = end < n ? (text[end] as string) : "";
      if (after === "" || !AFTER_REF.test(after)) {
        out += text.slice(i, start) + visit(sheet, r[0]);
        i = end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** The sheet name a reference points at: a qualifier, or the formula's own sheet when unqualified. */
export function namesSheet(
  sheet: string | undefined,
  target: string,
  own: boolean,
): boolean {
  if (sheet === undefined) return own;
  return fold(sheet) === fold(target);
}

/** The reference with its rows mapped (single cell, range, or whole-row range); column-only references are kept. */
export function shiftRef(ref: string, map: RowMap): string {
  const parts = ref.split(":");
  if (parts.length === 1) {
    const c = parseCell(ref);
    if (c === null) return ref;
    return formatCell({ ...c, row: map.row(c.row) });
  }
  const [x, y] = parts as [string, string];
  const cx = parseCell(x);
  const cy = parseCell(y);
  if (cx !== null && cy !== null) {
    const [lo, hi] = map.range(cx.row, cy.row);
    const forward = cx.row <= cy.row;
    const first = forward ? lo : hi;
    const second = forward ? hi : lo;
    return `${formatCell({ ...cx, row: first })}:${formatCell({ ...cy, row: second })}`;
  }
  const rx = /^(\$?)(\d+)$/.exec(x);
  const ry = /^(\$?)(\d+)$/.exec(y);
  if (rx !== null && ry !== null) {
    const r1 = Number(rx[2]);
    const r2 = Number(ry[2]);
    const [lo, hi] = map.range(r1, r2);
    const forward = r1 <= r2;
    return `${rx[1]}${forward ? lo : hi}:${ry[1]}${forward ? hi : lo}`;
  }
  return ref;
}

/** A space-separated list of references (a `sqref`), each mapped with `shiftRef`. */
export function shiftSqref(sqref: string, map: RowMap): string {
  return sqref
    .split(/\s+/)
    .filter((s) => s !== "")
    .map((s) => shiftRef(s, map))
    .join(" ");
}

/** Shifts the rows of every reference to the target sheet in a formula. */
export function shiftFormula(
  text: string,
  target: string,
  ownSheet: boolean,
  map: RowMap,
): string {
  return rewriteFormula(text, (sheet, ref) =>
    namesSheet(sheet, target, ownSheet) ? shiftRef(ref, map) : ref,
  );
}

/** The references of a formula that name rows of the target sheet (cell, range or row references). */
export function rowRefsOf(
  text: string,
  target: string,
  ownSheet: boolean,
): string[] {
  const out: string[] = [];
  rewriteFormula(text, (sheet, ref) => {
    if (namesSheet(sheet, target, ownSheet) && /\d/.test(ref)) out.push(ref);
    return ref;
  });
  return out;
}

/** True when a formula refers to a row of the target sheet (any cell or range reference). */
export function refersToSheet(
  text: string,
  target: string,
  ownSheet: boolean,
): boolean {
  return rowRefsOf(text, target, ownSheet).length > 0;
}

function translatePart(p: string, dRow: number, dCol: number): string {
  const c = parseCell(p);
  if (c !== null) {
    const col = c.colAbs ? c.col : c.col + dCol;
    const row = c.rowAbs ? c.row : c.row + dRow;
    if (col < 0 || row < 1)
      throw new UnsafeRows("a shared formula that moves off the sheet");
    return formatCell({ ...c, col, row });
  }
  const r = /^(\$?)(\d+)$/.exec(p);
  if (r !== null) {
    const row = r[1] === "$" ? Number(r[2]) : Number(r[2]) + dRow;
    if (row < 1)
      throw new UnsafeRows("a shared formula that moves off the sheet");
    return `${r[1]}${row}`;
  }
  return p;
}

/**
 * The formula with the rows of its references to the target sheet moved by `dRow`: relative rows move, absolute
 * rows stay, and every other reference is left alone.
 */
export function moveFormulaRows(
  text: string,
  target: string,
  ownSheet: boolean,
  dRow: number,
): string {
  return rewriteFormula(text, (sheet, ref) =>
    namesSheet(sheet, target, ownSheet)
      ? ref
          .split(":")
          .map((p) => translatePart(p, dRow, 0))
          .join(":")
      : ref,
  );
}

/** A formula copied by (dRow, dCol): relative references move, absolute ones stay (shared formulas). */
export function translateFormula(
  text: string,
  dRow: number,
  dCol: number,
): string {
  return rewriteFormula(text, (_sheet, ref) =>
    ref
      .split(":")
      .map((p) => translatePart(p, dRow, dCol))
      .join(":"),
  );
}
