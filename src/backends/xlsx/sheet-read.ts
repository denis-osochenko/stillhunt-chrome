/** A worksheet read as the rows of a document table, plus which of its cells are formulas. */
import type { Cell } from "@/tracker/parse";
import { cellPosition, readCellValue } from "./cell-values";
import {
  attr,
  childElement,
  elementChildren,
  textOf,
  type XmlDoc,
  type XmlElement,
} from "./xml";

export interface SheetGrid {
  /** rows[r - 1] is sheet row r; trailing blank cells are dropped from each row. */
  rows: Cell[][];
  /** "rowIndex:columnIndex" (0-based, header row 0) of the cells that hold a formula. */
  formulas: Set<string>;
  /** "rowIndex:columnIndex" of the cells that hold a number or a boolean, with the cell's style index (0 when none). */
  numbers: Map<string, { value: number | boolean; style: number }>;
}

/** The <sheetData> element of a worksheet, when it has one. */
export function sheetDataOf(root: XmlElement): XmlElement | undefined {
  return childElement(root, "sheetData");
}

export function readSheet(doc: XmlDoc, sst: readonly string[]): SheetGrid {
  const rows: Cell[][] = [];
  const formulas = new Set<string>();
  const numbers = new Map<string, { value: number | boolean; style: number }>();
  const sheetData = sheetDataOf(doc.root);
  if (sheetData === undefined) return { rows, formulas, numbers };
  let seq = 0;
  for (const rowEl of elementChildren(sheetData, "row")) {
    seq++;
    const rNum = Number(attr(rowEl, "r") ?? seq);
    const cells: Cell[] = [];
    let cseq = 0;
    for (const c of elementChildren(rowEl, "c")) {
      const pos = cellPosition(c);
      const col = pos?.col ?? cseq;
      cseq++;
      const value = readCellValue(c, sst);
      cells[col] = value === "" ? (cells[col] ?? "") : value;
      if (childElement(c, "f") !== undefined)
        formulas.add(`${rNum - 1}:${col}`);
      if (typeof value === "number" || typeof value === "boolean")
        numbers.set(`${rNum - 1}:${col}`, {
          value,
          style: Number(attr(c, "s") ?? 0),
        });
    }
    for (let i = 0; i < cells.length; i++) cells[i] ??= "";
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    while (rows.length < rNum) rows.push([]);
    rows[rNum - 1] = cells;
  }
  return { rows, formulas, numbers };
}

/**
 * The formula cells of a worksheet, each as its address and its formula element, in order. Two sheets with the
 * same signature have their formulas where they were, with the same text.
 */
export function formulaSignature(root: XmlElement): string {
  const data = sheetDataOf(root);
  if (data === undefined) return "";
  return elementChildren(data, "row")
    .flatMap((row) => elementChildren(row, "c"))
    .flatMap((c) => {
      const f = childElement(c, "f");
      if (f === undefined) return [];
      const attrs = f.attrs.map((a) => `${a.name}=${a.value}`).join(" ");
      return [`${attr(c, "r") ?? ""}|${attrs}|${textOf(f)}`];
    })
    .join("\n");
}
