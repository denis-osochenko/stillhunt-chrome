/** Shared formulas: one text in the first cell, filled into the others (excel LLD §4). */
import { fileProblem } from "@/errors";
import { parseRange, shiftFormula } from "./refs";
import type { Sheet } from "./sheet";
import {
  attr,
  child,
  childrenOf,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

export interface FormulaCell {
  readonly cell: XmlElement;
  readonly f: XmlElement;
  /** For a cell that shares: the first cell's text and how far this one is from it. */
  readonly shared?: {
    readonly si: string;
    readonly text: string;
    readonly rows: number;
    readonly cols: number;
  };
}

/** Every cell of the sheet with an `f`, in order. */
export function formulaCellsOf(sheet: Sheet): FormulaCell[] {
  const out: FormulaCell[] = [];
  const masters = new Map<
    string,
    { text: string; top: number; left: number }
  >();
  for (const row of sheet.rowElements().values()) {
    for (const cell of childrenOf(row, "c")) {
      const f = child(cell, "f");
      if (!f) continue;
      const si = attr(f, "si");
      if (attr(f, "t") !== "shared" || si === undefined) {
        out.push({ cell, f });
        continue;
      }
      const at = parseRange(attr(cell, "r") ?? "");
      if (!at) throw fileProblem("unreadable");
      if (attr(f, "ref") !== undefined)
        masters.set(si, { text: textOf(f), top: at.top, left: at.left });
      const master = masters.get(si);
      if (!master) throw fileProblem("unreadable");
      const rows = at.top - master.top;
      const cols = at.left - master.left;
      out.push({ cell, f, shared: { si, text: master.text, rows, cols } });
    }
  }
  return out;
}

/** Writes out the shared formulas whose text `wanted` accepts; marks the sheet changed only then. */
export function expandShared(
  sheet: Sheet,
  wanted: (text: string) => boolean,
): void {
  const verdicts = new Map<string, boolean>();
  let changed = false;
  for (const { f, shared } of formulaCellsOf(sheet)) {
    if (!shared) continue;
    let verdict = verdicts.get(shared.si);
    if (verdict === undefined)
      verdicts.set(shared.si, (verdict = wanted(shared.text)));
    if (!verdict) continue;
    for (const name of ["t", "si", "ref"]) setAttr(f, name, null);
    setText(f, shiftFormula(shared.text, shared.rows, shared.cols));
    changed = true;
  }
  if (changed) sheet.root();
}

/** Writes shared formulas of the sheet out as plain ones. */
export function expandSharedFormulas(sheet: Sheet): void {
  expandShared(sheet, () => true);
}
