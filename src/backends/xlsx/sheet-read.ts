/** A worksheet read as the rows of a document table, plus which of its cells are formulas. */
import type { Cell } from "@/tracker/parse";
import { cellPosition, readCellValue } from "./cell-values";
import {
  attr,
  childElement,
  elementChildren,
  type XmlDoc,
  type XmlElement,
} from "./xml";

export interface SheetGrid {
  /** rows[r - 1] is sheet row r; trailing blank cells are dropped from each row. */
  rows: Cell[][];
  /** "rowIndex:columnIndex" (0-based, header row 0) of the cells that hold a formula. */
  formulas: Set<string>;
}

/** The <sheetData> element of a worksheet, when it has one. */
export function sheetDataOf(root: XmlElement): XmlElement | undefined {
  return childElement(root, "sheetData");
}

export function readSheet(doc: XmlDoc, sst: readonly string[]): SheetGrid {
  const rows: Cell[][] = [];
  const formulas = new Set<string>();
  const sheetData = sheetDataOf(doc.root);
  if (sheetData === undefined) return { rows, formulas };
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
    }
    for (let i = 0; i < cells.length; i++) cells[i] ??= "";
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    while (rows.length < rNum) rows.push([]);
    rows[rNum - 1] = cells;
  }
  return { rows, formulas };
}
