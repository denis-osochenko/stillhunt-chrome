/** The references in the other parts of the package (excel LLD §4). */
import type { Parts } from "./parts";
import { parseRange } from "./refs";
import { sameName, SOME_JOBS, unkept, type Rewriting } from "./rewriting";
import { checkControl } from "./sheet-references";
import type { Sheet } from "./sheet";
import {
  attr,
  child,
  childrenOf,
  descendants,
  textOf,
  type XmlElement,
} from "./xml";

/** The targets of one kind of relationship from any part, each once. */
function targets(parts: Parts, kind: string): string[] {
  const found = parts
    .names()
    .flatMap((name) => parts.related(name, kind).map((t) => t.path));
  return [...new Set(found)].filter((path) => parts.has(path));
}

const linked = (parts: Parts, source: string, kind: string) =>
  parts
    .related(source, kind)
    .map((t) => t.path)
    .filter((path) => parts.has(path));

function comments(r: Rewriting, sheet: Sheet): void {
  const { parts } = r.wb;
  for (const [kind, element] of [
    ["comments", "comment"],
    ["threadedComment", "threadedComment"],
  ] as const)
    for (const path of linked(parts, sheet.path, kind))
      for (const el of descendants(parts.xml(path).root, element))
        r.attribute(path, el, "ref", (v) => r.range(v, "link"));
}

/** The box of a comment: `x:Row` counts from 0, `x:Anchor` holds the top and bottom row third and seventh. */
function shape(r: Rewriting, path: string, data: XmlElement): void {
  const row = child(data, "Row");
  if (!row) return;
  const old = Number(textOf(row).trim());
  const delta = r.rowNow(old + 1) - 1 - old;
  if (delta === 0) return;
  r.setText(path, row, String(old + delta));
  const anchor = child(data, "Anchor");
  if (!anchor) return;
  const numbers = textOf(anchor).split(",").map(Number);
  if (numbers.length !== 8 || numbers.some(Number.isNaN)) return;
  const shift = Math.max(delta, -(numbers[2] as number));
  numbers[2] = (numbers[2] as number) + shift;
  numbers[6] = (numbers[6] as number) + shift;
  r.setText(path, anchor, numbers.join(", "));
}

/** Old VML is not always XML. On other tabs it only says what a control links to, which `ctrlProp` says too. */
function clientData(parts: Parts, path: string, needed: boolean) {
  try {
    return descendants(parts.xml(path).root, "ClientData");
  } catch (error) {
    if (needed) throw error;
    return [];
  }
}

function vml(r: Rewriting, sheet: Sheet): void {
  const { parts } = r.wb;
  for (const path of linked(parts, sheet.path, "vmlDrawing"))
    for (const data of clientData(parts, path, r.isMoving(sheet.title))) {
      for (const name of ["FmlaLink", "FmlaRange"])
        for (const el of childrenOf(data, name))
          checkControl(r, textOf(el).trim(), sheet.title);
      if (r.isMoving(sheet.title)) shape(r, path, data);
    }
  for (const path of linked(parts, sheet.path, "ctrlProp")) {
    const root = parts.xml(path).root;
    for (const name of ["fmlaLink", "fmlaRange"]) {
      const value = attr(root, name);
      if (value) checkControl(r, value, sheet.title);
    }
  }
}

function tables(r: Rewriting, sheet: Sheet): void {
  const { parts } = r.wb;
  const own = r.isMoving(sheet.title);
  for (const path of linked(parts, sheet.path, "table")) {
    const table = parts.xml(path).root;
    if (own) {
      const range = parseRange(attr(table, "ref") ?? "");
      const totals = Number(attr(table, "totalsRowCount") ?? 0);
      const { lastJob } = r.move;
      if (
        range &&
        range.top <= Math.max(lastJob, 1) &&
        (range.top !== 1 || range.bottom - totals < lastJob)
      )
        unkept("a table that covers only some of the jobs");
      r.attribute(path, table, "ref", (v) => r.range(v, "headed"));
      for (const name of ["autoFilter", "sortState"]) {
        const el = child(table, name);
        if (!el) continue;
        for (const part of [el, ...descendants(el, "sortState")])
          r.attribute(path, part, "ref", (v) => r.range(v, "view"));
        for (const part of descendants(el, "sortCondition"))
          r.attribute(path, part, "ref", (v) => r.range(v, "view"));
      }
    }
    // Relative rows of a column's formula count from the first row of data.
    for (const el of descendants(table, "calculatedColumnFormula"))
      r.content(path, el, (text) =>
        r.rule(text, sheet.title, { from: 2, to: 2, rows: 2, split: false }),
      );
    for (const el of descendants(table, "totalsRowFormula"))
      r.content(path, el, (text) => r.formula(text, sheet.title));
  }
}

function charts(r: Rewriting): void {
  const { parts } = r.wb;
  const paths = [...targets(parts, "chart"), ...targets(parts, "chartEx")];
  for (const path of paths) {
    const root = parts.xml(path).root;
    for (const el of [...descendants(root, "f"), ...descendants(root, "sqref")])
      if (!childrenOf(el).length)
        r.content(path, el, (text) => r.formula(text, ""));
  }
  // A shape may show the text of a cell.
  for (const path of targets(parts, "drawing"))
    for (const el of descendants(parts.xml(path).root, "sp"))
      r.attribute(path, el, "textlink", (v) => r.formula(v, ""));
}

function pivotSources(r: Rewriting): void {
  const { parts } = r.wb;
  for (const path of targets(parts, "pivotCacheDefinition")) {
    const source = child(parts.xml(path).root, "cacheSource");
    if (!source) continue;
    for (const el of [
      ...descendants(source, "worksheetSource"),
      ...descendants(source, "rangeSet"),
    ]) {
      const sheet = attr(el, "sheet");
      // A source in another workbook has a relationship id.
      if (!sheet || !r.isMoving(sheet)) continue;
      if (el.attrs.some(([name]) => name.endsWith(":id"))) continue;
      r.attribute(path, el, "ref", (v) => r.range(v, "headed"));
    }
  }
}

/** Filters kept as hidden names follow their filter; a print area is left as it is. */
const FILTER_NAME = /(^_xlnm\._FilterDatabase|\.wvu\.FilterData)$/i;
const PRINT_NAME = /(^_xlnm\.Print_Area|\.wvu\.PrintArea)$/i;

function definedNames(r: Rewriting): void {
  const { path, parts } = r.wb;
  const root = parts.xml(path).root;
  const list = child(root, "definedNames");
  if (!list) return;
  const sheets = child(root, "sheets");
  const titles = (sheets ? childrenOf(sheets, "sheet") : []).map(
    (el) => attr(el, "name") ?? "",
  );
  for (const el of childrenOf(list, "definedName")) {
    const name = attr(el, "name") ?? "";
    if (PRINT_NAME.test(name)) continue;
    const local = attr(el, "localSheetId");
    const home = local === undefined ? "" : (titles[Number(local)] ?? "");
    r.content(path, el, (text) => {
      if (!FILTER_NAME.test(name)) return r.name(text, home);
      const bang = text.lastIndexOf("!");
      const title = text.slice(0, bang).replace(/^'|'$/g, "");
      if (bang < 0 || !sameName(title.replaceAll("''", "'"), r.move.sheet))
        return text;
      const ref = text.slice(bang + 1);
      const plain = ref.replaceAll("$", "");
      if (!parseRange(plain)) unkept(SOME_JOBS);
      const next = r.range(plain, "view");
      return next === plain
        ? text
        : text.slice(0, bang + 1) + next.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
    });
  }
}

export function partReferences(r: Rewriting): void {
  definedNames(r);
  for (const sheet of r.wb.sheets) {
    vml(r, sheet);
    tables(r, sheet);
    if (r.isMoving(sheet.title)) comments(r, sheet);
  }
  charts(r);
  pivotSources(r);
}
