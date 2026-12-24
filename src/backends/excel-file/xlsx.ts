/**
 * Reads and writes the parts of an `.xlsx` workbook (HLD §6.1). The workbook
 * keeps every original part; only parts the backend mutates are re-serialized,
 * so everything else (drawings, comments, user sheets) survives byte for byte.
 * Row moves re-letter the moved rows; nothing here knows about the tracker's
 * columns — the backend layer maps cells and tables.
 */
import type { Cell } from "@/tracker/parse";
import { readZip, writeZip, type ZipEntry } from "./zip";
import {
  attr,
  childrenNamed,
  decodeRefs,
  element,
  find,
  parseXml,
  rootOf,
  serializeXml,
  setAttr,
  textOf,
  type XmlElement,
  type XmlNode,
} from "./xml";

export const WORKBOOK_PART = "xl/workbook.xml";
export const WORKBOOK_RELS = "xl/_rels/workbook.xml.rels";
export const CONTENT_TYPES = "[Content_Types].xml";
export const SHARED_STRINGS = "xl/sharedStrings.xml";
export const STYLES_PART = "xl/styles.xml";

/** The worksheet child order of ECMA-376 CT_Worksheet, for schema-legal inserts. */
export const WORKSHEET_ORDER: readonly string[] = [
  "sheetPr",
  "dimension",
  "sheetViews",
  "sheetFormatPr",
  "cols",
  "sheetData",
  "sheetCalcPr",
  "sheetProtection",
  "protectedRanges",
  "scenarios",
  "autoFilter",
  "sortState",
  "dataConsolidate",
  "customSheetViews",
  "mergeCells",
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
  "printOptions",
  "pageMargins",
  "pageSetup",
  "headerFooter",
  "rowBreaks",
  "colBreaks",
  "customProperties",
  "cellWatches",
  "ignoredErrors",
  "smartTags",
  "drawing",
  "legacyDrawing",
  "legacyDrawingHF",
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

/** One sheet of the workbook, as listed in `xl/workbook.xml`. */
export interface XlSheet {
  /** The decoded sheet name. */
  title: string;
  sheetId: number;
  /** The relationship id in `xl/_rels/workbook.xml.rels`. */
  rid: string;
  /** The part path inside the package, e.g. `xl/worksheets/sheet1.xml`. */
  path: string;
}

/** A parsed package: original bytes, parsed docs and the sheets they hold. */
export interface Xlsx {
  parts: Map<string, Uint8Array>;
  /** Parsed top-level nodes of each part that has been read. */
  docs: Map<string, XmlNode[]>;
  dirty: Set<string>;
  sheets: XlSheet[];
  shared?: string[];
}

/** Thrown when the package is not a readable workbook; mapped to a TrackerError. */
export class XlsxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Read a package into its parts and sheet list. Throws ZipError or XlsxError. */
export async function readXlsx(bytes: Uint8Array): Promise<Xlsx> {
  const parts = new Map<string, Uint8Array>();
  for (const part of await readZip(bytes)) parts.set(part.name, part.bytes);
  const x: Xlsx = { parts, docs: new Map(), dirty: new Set(), sheets: [] };
  const wb = workbookRoot(x);
  const sheetsEl = find(wb, "sheets");
  if (sheetsEl === null)
    throw new XlsxError("The workbook has no sheets element");
  const rels = workbookRels(x).map;
  for (const sheet of childrenNamed(sheetsEl, "sheet")) {
    const rid = attr(sheet, "r:id") ?? attr(sheet, "id");
    const path = rid === undefined ? undefined : rels.get(rid);
    if (path === undefined) continue; // external or dangling: not editable
    x.sheets.push({
      title: decodeRefs(attr(sheet, "name") ?? ""),
      sheetId: Number(attr(sheet, "sheetId") ?? "0"),
      rid: rid ?? "",
      path,
    });
  }
  return x;
}

/** The parsed nodes of a part, cached; null when the part is absent. */
export function parsePart(x: Xlsx, path: string): XmlNode[] | null {
  const cached = x.docs.get(path);
  if (cached !== undefined) return cached;
  const bytes = x.parts.get(path);
  if (bytes === undefined) return null;
  const nodes = parseXml(decoder.decode(bytes));
  x.docs.set(path, nodes);
  return nodes;
}

export function markDirty(x: Xlsx, path: string): void {
  x.dirty.add(path);
}

export function workbookRoot(x: Xlsx): XmlElement {
  const root = rootOf(parsePart(x, WORKBOOK_PART) ?? []);
  if (root === null) throw new XlsxError("The workbook part has no root");
  return root;
}

/** Insert `child` into `root` at its schema position among known children. */
export function insertInOrder(
  root: XmlElement,
  child: XmlElement,
  order: readonly string[],
): void {
  const rank = (n: XmlElement): number => {
    const i = order.indexOf(n.name);
    return i === -1 ? order.length : i;
  };
  const at = root.children.findIndex(
    (c) => c.kind === "element" && rank(c) > rank(child),
  );
  if (at === -1) root.children.push(child);
  else root.children.splice(at, 0, child);
}

function resolveTarget(target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out: string[] = [];
  for (const seg of `xl/${target}`.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

/** The workbook's relationships: id → part path, plus the rels root. */
export function workbookRels(x: Xlsx): {
  map: Map<string, string>;
  root: XmlElement | null;
} {
  const root = rootOf(parsePart(x, WORKBOOK_RELS) ?? []);
  const map = new Map<string, string>();
  if (root !== null)
    for (const rel of childrenNamed(root, "Relationship")) {
      if (attr(rel, "TargetMode") === "External") continue;
      const target = attr(rel, "Target");
      const id = attr(rel, "Id");
      if (target === undefined || id === undefined) continue;
      map.set(id, resolveTarget(target));
    }
  return { map, root };
}

/** The root element of a sheet's part; throws when it is missing or malformed. */
export function sheetRoot(x: Xlsx, sheet: XlSheet): XmlElement {
  const root = rootOf(parsePart(x, sheet.path) ?? []);
  if (root === null)
    throw new XlsxError(`The sheet "${sheet.title}" has no readable part`);
  return root;
}

/** The `<sheetData>` element, or null when the sheet has none. */
export function sheetDataEl(x: Xlsx, sheet: XlSheet): XmlElement | null {
  return childrenNamed(sheetRoot(x, sheet), "sheetData")[0] ?? null;
}

/** The `<row>` element at a 1-based sheet row, or null. */
export function rowEl(
  x: Xlsx,
  sheet: XlSheet,
  rowNumber: number,
): XmlElement | null {
  const data = sheetDataEl(x, sheet);
  if (data === null) return null;
  return (
    childrenNamed(data, "row").find(
      (r) => Number(attr(r, "r") ?? "0") === rowNumber,
    ) ?? null
  );
}

/** The `<c>` element of a 1-based row and 0-based column, or null. */
export function cellEl(
  x: Xlsx,
  sheet: XlSheet,
  rowNumber: number,
  col: number,
): XmlElement | null {
  const row = rowEl(x, sheet, rowNumber);
  if (row === null) return null;
  return (
    childrenNamed(row, "c").find((c) => refCol(attr(c, "r") ?? "") === col) ??
    null
  );
}

export function refCol(ref: string): number {
  const m = /^([A-Za-z]+)\d+$/.exec(ref);
  if (m === null) return NaN;
  let n = 0;
  for (const ch of (m[1] ?? "").toUpperCase())
    n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function ensureSheetData(root: XmlElement): XmlElement {
  const data = childrenNamed(root, "sheetData")[0];
  if (data !== undefined) return data;
  const created = element("sheetData");
  insertInOrder(root, created, WORKSHEET_ORDER);
  return created;
}

function sharedStrings(x: Xlsx): string[] {
  if (x.shared === undefined) {
    const root = rootOf(parsePart(x, SHARED_STRINGS) ?? []);
    x.shared =
      root === null ? [] : childrenNamed(root, "si").map((si) => textOf(si));
  }
  return x.shared;
}

/** A sheet's grid (holes where cells are absent) and its formula cell keys. */
export interface SheetGrid {
  rows: Cell[][];
  /** "rowIndex:colIndex" 0-based, header row 0 (board HLD §8.3). */
  formulas: Set<string>;
}

/** Read a sheet into a grid; formula cells keep their cached result as the value. */
export function sheetGrid(x: Xlsx, sheet: XlSheet): SheetGrid {
  const data = sheetDataEl(x, sheet);
  const rows: Cell[][] = [];
  const formulas = new Set<string>();
  if (data === null) return { rows, formulas };
  const shared = sharedStrings(x);
  for (const rowEl0 of childrenNamed(data, "row")) {
    const r = Number(attr(rowEl0, "r") ?? "0");
    if (!Number.isInteger(r) || r < 1) continue;
    while (rows.length < r) rows.push([]);
    const row = rows[r - 1] ?? [];
    rows[r - 1] = row;
    for (const c of childrenNamed(rowEl0, "c")) {
      const ref = attr(c, "r");
      const col = ref === undefined ? row.length : refCol(ref);
      if (!Number.isInteger(col) || col < 0) continue;
      while (row.length < col) row.push(null);
      row[col] = cellValue(c, shared);
      if (find(c, "f") !== null) formulas.add(`${r - 1}:${col}`);
    }
  }
  return { rows, formulas };
}

function cellValue(c: XmlElement, shared: string[]): Cell {
  const t = attr(c, "t");
  const v = find(c, "v");
  if (t === "inlineStr") {
    const is = find(c, "is");
    return is === null ? "" : textOf(is);
  }
  if (t === "s") {
    if (v === null) return null;
    return shared[Number(textOf(v))] ?? "";
  }
  if (t === "str" || t === "e") return v === null ? "" : textOf(v);
  if (t === "b") return v === null ? null : textOf(v) === "1";
  if (v === null) return null;
  const raw = textOf(v);
  const n = Number(raw);
  return raw !== "" && Number.isFinite(n) ? n : raw;
}

/** True when any cell of the sheet holds a formula. */
export function sheetHasFormulas(x: Xlsx, sheet: XlSheet): boolean {
  return find(sheetRoot(x, sheet), "f") !== null;
}

/** The highest 1-based row number with a `<row>` element; 0 when empty. */
export function lastRowNumber(x: Xlsx, sheet: XlSheet): number {
  const data = sheetDataEl(x, sheet);
  if (data === null) return 0;
  return childrenNamed(data, "row").reduce(
    (max, r) => Math.max(max, Number(attr(r, "r") ?? "0")),
    0,
  );
}

/** The XML declaration every OOXML part starts with. */
export function xmlDecl(): { kind: "pi"; raw: string } {
  return {
    kind: "pi",
    raw: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  };
}

export function addContentType(x: Xlsx, path: string, kind: string): void {
  const root = rootOf(parsePart(x, CONTENT_TYPES) ?? []);
  if (root === null) return;
  const override = element("Override");
  setAttr(override, "PartName", `/${path}`);
  setAttr(
    override,
    "ContentType",
    `application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml`,
  );
  root.children.push(override);
  markDirty(x, CONTENT_TYPES);
}

/** Serialize the workbook: dirty parts from their docs, the rest byte for byte. */
export async function writeXlsx(x: Xlsx): Promise<Uint8Array> {
  dropCalcChain(x);
  setFullCalcOnLoad(x);
  const entries: ZipEntry[] = [];
  for (const [path, bytes] of x.parts) {
    if (!x.dirty.has(path)) {
      entries.push({ name: path, bytes });
      continue;
    }
    const nodes = x.docs.get(path);
    entries.push({
      name: path,
      bytes: nodes === undefined ? bytes : encoder.encode(serializeXml(nodes)),
    });
  }
  return writeZip(entries);
}

/**
 * Excel rebuilds `calcChain.xml` itself; a stale chain pointing at rows that
 * moved makes Excel complain, so every write drops it and marks the workbook
 * for a full recalculation on open (HLD §5).
 */
function dropCalcChain(x: Xlsx): void {
  const chain = [...x.parts.keys()].find((p) => /calcChain\.xml$/i.test(p));
  if (chain === undefined) return;
  x.parts.delete(chain);
  const ct = rootOf(parsePart(x, CONTENT_TYPES) ?? []);
  if (ct !== null) {
    for (const ov of childrenNamed(ct, "Override"))
      if (attr(ov, "PartName") === `/${chain}`)
        ct.children.splice(ct.children.indexOf(ov), 1);
    markDirty(x, CONTENT_TYPES);
  }
  const { root: relsRoot } = workbookRels(x);
  if (relsRoot !== null) {
    let dropped = false;
    for (const rel of childrenNamed(relsRoot, "Relationship"))
      if (resolveTarget(attr(rel, "Target") ?? "") === chain) {
        relsRoot.children.splice(relsRoot.children.indexOf(rel), 1);
        dropped = true;
      }
    if (dropped) markDirty(x, WORKBOOK_RELS);
  }
}

function setFullCalcOnLoad(x: Xlsx): void {
  const wb = workbookRoot(x);
  let calc = find(wb, "calcPr");
  if (calc === null) {
    calc = element("calcPr");
    const ext = wb.children.find(
      (c) => c.kind === "element" && c.name === "extLst",
    );
    if (ext !== undefined)
      wb.children.splice(wb.children.indexOf(ext), 0, calc);
    else wb.children.push(calc);
  }
  setAttr(calc, "fullCalcOnLoad", "1");
  markDirty(x, WORKBOOK_PART);
}
