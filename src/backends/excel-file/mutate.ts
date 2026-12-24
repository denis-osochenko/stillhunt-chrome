/**
 * Cell and row mutations of a parsed workbook (HLD §6.1): one cell's value,
 * inserted, appended and reordered rows, and new sheets. Nothing here knows
 * about the tracker's columns — the layers above map cells and tables.
 */
import type { Cell } from "@/tracker/parse";
import { columnLetter } from "@/tracker/formulas";
import {
  attr,
  childrenNamed,
  element,
  find,
  removeAttr,
  serializeXml,
  setAttr,
  setText,
  type XmlElement,
} from "./xml";
import {
  addContentType,
  ensureSheetData,
  lastRowNumber,
  markDirty,
  refCol,
  sheetDataEl,
  sheetRoot,
  workbookRels,
  workbookRoot,
  xmlDecl,
  XlsxError,
  WORKBOOK_PART,
  WORKBOOK_RELS,
  type XlSheet,
  type Xlsx,
} from "./xlsx";

const encoder = new TextEncoder();

function ensureRow(data: XmlElement, rowNumber: number): XmlElement {
  const existing = rowAt(data, rowNumber);
  if (existing !== null) return existing;
  const row = element("row");
  setAttr(row, "r", String(rowNumber));
  insertRowElement(data, row, rowNumber);
  return row;
}

function rowAt(data: XmlElement, rowNumber: number): XmlElement | null {
  return (
    childrenNamed(data, "row").find(
      (r) => Number(attr(r, "r") ?? "0") === rowNumber,
    ) ?? null
  );
}

function insertRowElement(
  data: XmlElement,
  row: XmlElement,
  rowNumber: number,
): void {
  const rows = childrenNamed(data, "row");
  const found = rows.find((r) => Number(attr(r, "r") ?? "0") > rowNumber);
  if (found === undefined) data.children.push(row);
  else data.children.splice(data.children.indexOf(found), 0, row);
}

function ensureCell(
  row: XmlElement,
  rowNumber: number,
  col: number,
): XmlElement {
  const existing = childrenNamed(row, "c").find(
    (c) => refCol(attr(c, "r") ?? "") === col,
  );
  if (existing !== undefined) return existing;
  const cell = element("c");
  setAttr(cell, "r", `${columnLetter(col)}${rowNumber}`);
  const cells = childrenNamed(row, "c");
  const found = cells.find((c) => refCol(attr(c, "r") ?? "") > col);
  if (found === undefined) row.children.push(cell);
  else row.children.splice(row.children.indexOf(found), 0, cell);
  return cell;
}

/**
 * Write one cell: numbers stay numbers, booleans `t="b"`, other strings become
 * inline strings, and null or "" blanks the cell (its style stays). A formula
 * in the cell is replaced by the literal value.
 */
export function setCellValue(
  x: Xlsx,
  sheet: XlSheet,
  rowNumber: number,
  col: number,
  value: Cell,
): void {
  const data = ensureSheetData(sheetRoot(x, sheet));
  const cell = ensureCell(ensureRow(data, rowNumber), rowNumber, col);
  cell.children = cell.children.filter(
    (ch) =>
      ch.kind !== "element" ||
      (ch.name !== "v" && ch.name !== "is" && ch.name !== "f"),
  );
  if (value === null || value === "") {
    removeAttr(cell, "t");
  } else if (typeof value === "number") {
    removeAttr(cell, "t");
    const v = element("v");
    setText(v, String(value));
    cell.children.push(v);
  } else if (typeof value === "boolean") {
    setAttr(cell, "t", "b");
    const v = element("v");
    setText(v, value ? "1" : "0");
    cell.children.push(v);
  } else {
    setAttr(cell, "t", "inlineStr");
    const is = element("is");
    const t = element("t");
    setAttr(t, "xml:space", "preserve");
    setText(t, value);
    is.children.push(t);
    cell.children.push(is);
  }
  markDirty(x, sheet.path);
}

function reletter(row: XmlElement, rowNumber: number): void {
  setAttr(row, "r", String(rowNumber));
  for (const c of childrenNamed(row, "c")) {
    const m = /^([A-Za-z]+)\d+$/.exec(attr(c, "r") ?? "");
    if (m !== null) setAttr(c, "r", `${m[1]}${rowNumber}`);
  }
}

/**
 * Reorder the sheet's data rows (sheet rows 2..n+1) so position i holds the
 * row that was at `order[i] + 2`; rows below stay. `order` must be a
 * permutation of 0..n-1. Moved rows are re-lettered.
 */
export function reorderRows(x: Xlsx, sheet: XlSheet, order: number[]): void {
  const data = sheetDataEl(x, sheet);
  if (data === null) return;
  const n = order.length;
  const seen = new Array<boolean>(n).fill(false);
  for (const i of order) {
    if (!Number.isInteger(i) || i < 0 || i >= n || seen[i])
      throw new Error(
        `order must be a permutation of 0..${n - 1}, got ${JSON.stringify(order)}`,
      );
    seen[i] = true;
  }
  const originals = childrenNamed(data, "row");
  const byRow = new Map<number, XmlElement>();
  for (const r of originals) byRow.set(Number(attr(r, "r") ?? "0"), r);
  const kept = originals.filter(
    (r) =>
      Number(attr(r, "r") ?? "0") > n + 1 || Number(attr(r, "r") ?? "0") === 1,
  );
  const header = byRow.get(1);
  const next: XmlElement[] = [];
  if (header !== undefined) next.push(header);
  for (let i = 0; i < n; i++) {
    const from = order[i];
    let el = from === undefined ? undefined : byRow.get(from + 2);
    if (el === undefined) {
      el = element("row");
      setAttr(el, "r", String(i + 2));
    }
    reletter(el, i + 2);
    next.push(el);
  }
  data.children = [...next, ...kept.filter((r) => r !== header)];
  markDirty(x, sheet.path);
}

/** Insert an empty row at a 1-based sheet row, shifting the rows below down. */
export function insertRow(x: Xlsx, sheet: XlSheet, at: number): void {
  const data = ensureSheetData(sheetRoot(x, sheet));
  const below = childrenNamed(data, "row")
    .filter((r) => Number(attr(r, "r") ?? "0") >= at)
    .sort((a, b) => Number(attr(b, "r") ?? "0") - Number(attr(a, "r") ?? "0"));
  for (const r of below) reletter(r, Number(attr(r, "r") ?? "0") + 1);
  const row = element("row");
  setAttr(row, "r", String(at));
  insertRowElement(data, row, at);
  markDirty(x, sheet.path);
}

/** Append an empty row after the last one; returns its 1-based row number. */
export function appendRow(x: Xlsx, sheet: XlSheet): number {
  const at = lastRowNumber(x, sheet) + 1;
  insertRow(x, sheet, at);
  return at;
}

/** Add a sheet: a new part, a workbook entry, a relationship and a content type. */
export function addSheet(x: Xlsx, title: string): XlSheet {
  const wb = workbookRoot(x);
  const sheetsEl = find(wb, "sheets");
  if (sheetsEl === null) throw new XlsxError("The workbook has no sheets");
  let n = 1;
  while (x.parts.has(`xl/worksheets/sheet${n}.xml`)) n++;
  const path = `xl/worksheets/sheet${n}.xml`;
  const part = element("worksheet");
  part.attrs.push({
    name: "xmlns",
    quote: '"',
    value: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  });
  part.children.push(element("sheetData"));
  x.parts.set(path, encoder.encode(serializeXml([xmlDecl(), part])));
  const sheetId = x.sheets.reduce((max, s) => Math.max(max, s.sheetId), 0) + 1;
  const { root: relsRoot, map } = workbookRels(x);
  const rid = `rId${[...map.keys()].reduce((max, id) => Math.max(max, Number(id.slice(3)) || 0), 0) + 1}`;
  const sheet = element("sheet");
  setAttr(sheet, "name", title);
  setAttr(sheet, "sheetId", String(sheetId));
  setAttr(sheet, "r:id", rid);
  sheetsEl.children.push(sheet);
  if (relsRoot !== null) {
    const rel = element("Relationship");
    setAttr(rel, "Id", rid);
    setAttr(
      rel,
      "Type",
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
    );
    setAttr(rel, "Target", `worksheets/sheet${n}.xml`);
    relsRoot.children.push(rel);
    markDirty(x, WORKBOOK_RELS);
  }
  addContentType(x, path, "worksheet");
  markDirty(x, WORKBOOK_PART);
  return { title, sheetId, rid, path };
}
