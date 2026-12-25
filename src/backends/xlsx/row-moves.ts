// Sorts the job rows and adds one, taking along everything that points at them (Excel HLD §7).
import { MAX_ROW, parseArea, parseCell, cellName } from "./a1";
import {
  moveCellFormulas,
  moveLinks,
  moveRules,
  ReferenceMover,
  setAreaAttr,
  type Report,
} from "./references";
import { FIRST_JOB, RowMap, type Rows } from "./row-map";
import type { Sheet } from "./sheet";
import { sameName, type Workbook } from "./workbook";
import {
  attr,
  child,
  childrenOf,
  descendants,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

/**
 * Rewrites every reference to the main tab's rows for `map`, and reports what
 * cannot follow. With a map that moves nothing this only checks: nothing changes.
 */
export function moveReferences(
  book: Workbook,
  main: Sheet,
  map: RowMap,
  report: Report,
): void {
  const m = new ReferenceMover(book, main, map, report);
  for (const tab of book.tabs()) {
    if (!tab.isWorksheet) continue;
    // Large tabs that never name the main tab need no reading.
    if (tab.part !== main.part && !mentions(book, tab.part, main.name))
      continue;
    const sheet = tab.part === main.part ? main : book.sheet(tab);
    const changed = [
      moveCellFormulas(m, sheet),
      moveRules(m, sheet),
      moveLinks(m, sheet),
    ];
    if (changed.includes(true)) sheet.touch();
  }
  moveNames(book, m);
  moveDrawings(book, m);
  movePivotSources(book, m);
  moveTables(book, m);
  if (map.moves) {
    moveComments(book, m);
    moveSheetAreas(m);
  }
}

/** Whether a part's text can hold a reference to the tab `name`. */
function mentions(book: Workbook, part: string, name: string): boolean {
  if (!/^[\p{L}\p{N} _.-]+$/u.test(name)) return true; // may be written escaped
  const text = book.pkg.text(part) ?? "";
  // A letter can also be written as a number: "&#220;bersicht".
  return text.toLowerCase().includes(name.toLowerCase()) || /&#/.test(text);
}

const FILTER_NAME = "_xlnm._filterdatabase";

function moveNames(book: Workbook, m: ReferenceMover): void {
  let changed = false;
  const tabs = book.tabs();
  const main = tabs.findIndex((t) => t.part === m.main.part);
  for (const el of book.definedNames()) {
    const name = (attr(el, "name") ?? "").toLowerCase();
    if (name === FILTER_NAME) {
      if (attr(el, "localSheetId") === String(main))
        changed = growFilterName(el, m.map) || changed;
      continue;
    }
    // A print area is a place on the sheet; one that covers some jobs stays where it is.
    const quiet = name.startsWith("_xlnm.");
    const mover = quiet ? new ReferenceMover(book, m.main, m.map, () => {}) : m;
    const next = mover.formula(
      textOf(el),
      null,
      `the named range “${attr(el, "name") ?? ""}”`,
      // A row without `$` is read from the cell that uses the name.
      (ref) => ref.fixed.r1 && ref.fixed.r2,
      "outside",
    );
    if (next === undefined) continue;
    setText(el, next);
    changed = true;
  }
  if (changed) book.pkg.touch(book.part);
}

/**
 * The last row of a filter or table that starts at the header: the last job, or
 * the row below the jobs that it ends on, such as a total, wherever that goes.
 */
const grown = (r2: number, map: RowMap): number =>
  r2 > map.last ? map.row(r2) : Math.max(map.lastAfter, FIRST_JOB);

function growFilterName(el: XmlElement, map: RowMap): boolean {
  const text = textOf(el);
  const next = text.replace(
    /^(.*!\$[A-Z]+\$1:\$[A-Z]+\$)(\d+)$/,
    (_, head, r) => String(head) + String(grown(Number(r), map)),
  );
  if (!map.moves || next === text) return false;
  setText(el, next);
  return true;
}

const contentIs = (book: Workbook, part: string, words: RegExp): boolean =>
  words.test(book.pkg.contentType(part) ?? "");

/** Charts anywhere, and shapes and pictures that show a cell. */
function moveDrawings(book: Workbook, m: ReferenceMover): void {
  for (const part of book.pkg.parts()) {
    if (!/\.xml$/i.test(part)) continue;
    const isChart = contentIs(book, part, /drawingml\.chart\+xml|chartex\+xml/);
    if (!isChart && !contentIs(book, part, /\bdrawing\+xml/)) continue;
    if (!mentions(book, part, m.main.name)) continue;
    const root = book.pkg.xml(part)?.root;
    if (!root) continue;
    let changed = false;
    for (const f of isChart
      ? [...descendants(root, "f"), ...descendants(root, "sqref")]
      : [])
      changed =
        ReferenceMover.text(f, m.formula(textOf(f), null, "a chart")) ||
        changed;
    for (const [local, name] of [
      ["sp", "textlink"],
      ["cameraTool", "cellRange"],
    ] as const)
      for (const el of descendants(root, local)) {
        const next = m.formula(attr(el, name) ?? "", null, "a shape");
        if (next === undefined) continue;
        setAttr(el, name, next);
        changed = true;
      }
    if (changed) book.pkg.touch(part);
  }
}

function movePivotSources(book: Workbook, m: ReferenceMover): void {
  for (const part of book.pkg.parts()) {
    if (!contentIs(book, part, /pivotCacheDefinition\+xml/)) continue;
    const root = book.pkg.xml(part)?.root;
    for (const src of root
      ? [
          ...descendants(root, "worksheetSource"),
          ...descendants(root, "rangeSet"),
        ]
      : []) {
      const sheet = attr(src, "sheet");
      // A source with a relationship id is another workbook.
      if (!sheet || !sameName(sheet, m.main.name) || hasRel(src)) continue;
      const place = "a pivot table that covers only some of the jobs";
      if (m.areaAttr(src, "ref", place)) book.pkg.touch(part);
    }
  }
}

const hasRel = (el: XmlElement): boolean =>
  el.attrs.some((a) => /^[^:]+:id$/.test(a.name));

/** The parts of one kind that belong to the main tab. */
export const partsOf = (book: Workbook, part: string, type: string): string[] =>
  book.pkg
    .rels(part)
    .filter((r) => r.type === type && !r.external && book.pkg.has(r.target))
    .map((r) => r.target);

/** Tables of any tab hold formulas; those of the main tab also cover jobs. */
function moveTables(book: Workbook, m: ReferenceMover): void {
  for (const tab of book.tabs())
    for (const part of partsOf(book, tab.part, "table")) {
      const root = book.pkg.xml(part)?.root;
      if (!root) continue;
      const onMain = tab.part === m.main.part;
      let changed = false;
      for (const local of ["calculatedColumnFormula", "totalsRowFormula"])
        for (const f of descendants(root, local)) {
          // The pattern for new rows, as the table's first row reads it: a row
          // without `$` is "this row". The cells' own formulas move by themselves.
          const next = m.formula(
            textOf(f),
            onMain ? m.main : null,
            "a table formula",
            (ref) => (ref.fixed.r1 && ref.fixed.r2) || (!onMain && ref.range),
            onMain ? undefined : "outside",
          );
          changed = ReferenceMover.text(f, next) || changed;
        }
      if (onMain && m.map.moves) changed = growArea(root, m.map) || changed;
      if (changed) book.pkg.touch(part);
    }
}

/** A table or filter over the header and the jobs reaches the last job. */
function growArea(el: XmlElement, map: RowMap): boolean {
  let changed = false;
  const area = parseArea(attr(el, "ref") ?? "");
  if (area?.r1 === 1)
    changed = setAreaAttr(el, "ref", { ...area, r2: grown(area.r2, map) });
  else if (area && area.r1 > map.last)
    changed = setAreaAttr(el, "ref", {
      ...area,
      r1: map.row(area.r1),
      r2: map.row(area.r2),
    });
  const filter = child(el, "autoFilter");
  if (filter) changed = growArea(filter, map) || changed;
  // It records how the rows were sorted before; Excel drops it on the next sort too.
  const sort = child(el, "sortState");
  if (sort) {
    el.children = el.children.filter((n) => n !== sort);
    changed = true;
  }
  return changed;
}

/** Notes and threaded comments: the kind of part, and its element with a `ref`. */
const NOTES = [
  ["comments", "comment"],
  ["threadedComment", "threadedComment"],
] as const;

function moveComments(book: Workbook, m: ReferenceMover): void {
  const main = m.main.part;
  for (const [type, local] of NOTES)
    for (const part of partsOf(book, main, type)) {
      const root = book.pkg.xml(part)?.root;
      if (!root) continue;
      let changed = false;
      for (const c of descendants(root, local)) {
        const at = parseCell(attr(c, "ref") ?? "");
        if (!at || m.map.row(at.row) === at.row) continue;
        setAttr(c, "ref", cellName(m.map.row(at.row), at.col));
        changed = true;
      }
      if (changed) book.pkg.touch(part);
    }
  // The notes' boxes live in VML, which is not always well formed: only the numbers are replaced.
  for (const part of partsOf(book, main, "vmlDrawing")) {
    const text = book.pkg.text(part) ?? "";
    const next = text.replace(
      /<([\w-]+):ClientData[^>]*ObjectType="Note"[\s\S]*?<\/\1:ClientData>/g,
      (note) => moveNote(note, m.map),
    );
    if (next !== text)
      book.pkg.put(part, next, book.pkg.contentType(part) ?? VML_TYPE);
  }
}

const VML_TYPE = "application/vnd.openxmlformats-officedocument.vmlDrawing";

/** Row numbers in VML count from 0; the box moves as far as its cell. */
function moveNote(note: string, map: RowMap): string {
  const row = Number(/:Row>\s*(\d+)\s*<\//.exec(note)?.[1] ?? NaN) + 1;
  const by = Number.isNaN(row) ? 0 : map.row(row) - row;
  if (by === 0) return note;
  return note
    .replace(/(:Row>\s*)\d+(\s*<\/)/, `$1${row - 1 + by}$2`)
    .replace(/(:Anchor>)([^<]*)(<\/)/, (_, open, list, close) => {
      const n = String(list).split(",");
      for (const i of [2, 6])
        n[i] = ` ${Math.max(0, Number(n[i] ?? "0") + by)}`;
      return `${String(open)}${n.join(",")}${String(close)}`;
    });
}

/** Merged cells, filter, watches and the used range of the main tab. */
function moveSheetAreas(m: ReferenceMover): void {
  const { main, map } = m;
  const root = main.root;
  for (const list of childrenOf(root, "mergeCells"))
    for (const el of childrenOf(list, "mergeCell"))
      m.areaAttr(el, "ref", "cells merged across jobs");
  for (const list of childrenOf(root, "cellWatches"))
    for (const el of childrenOf(list, "cellWatch")) {
      const at = parseCell(attr(el, "r") ?? "");
      if (at) setAttr(el, "r", cellName(map.row(at.row), at.col));
    }
  const filter = child(root, "autoFilter");
  if (filter) growArea(filter, map);
  const sort = child(root, "sortState");
  if (sort) root.children = root.children.filter((n) => n !== sort);
}

/** Moves the rows themselves. References must have been rewritten before. */
function moveCells(main: Sheet, map: RowMap): void {
  for (const f of main.formulas()) {
    const area = parseArea(attr(f.el, "ref") ?? "");
    if (area === null) continue;
    const to = map.area(area.r1, area.r2);
    if (to !== "split") setAreaAttr(f.el, "ref", { ...area, ...to });
  }
  main.renumber((r) => map.row(r));
}

/** Whether something is about row `row` alone: a note, a link, a formula that reads one of its cells. */
export function isReferredTo(
  book: Workbook,
  main: Sheet,
  row: number,
): boolean {
  let found = false;
  const at = (ref: string | undefined): void => {
    const a = parseArea(ref ?? "");
    if (a !== null && a.r1 <= row && row <= a.r2) found = true;
  };
  for (const [type, local] of NOTES)
    for (const part of partsOf(book, main.part, type)) {
      const root = book.pkg.xml(part)?.root;
      for (const c of root ? descendants(root, local) : []) at(attr(c, "ref"));
    }
  for (const list of childrenOf(main.root, "hyperlinks"))
    for (const link of childrenOf(list, "hyperlink")) at(attr(link, "ref"));
  // Without jobs, "A2" in a formula means the first job, so it can stand there.
  if (row === FIRST_JOB) return found;
  class Watch extends RowMap {
    override area(r1: number, r2: number): Rows {
      if (r1 === row && r2 === row) found = true;
      return { r1, r2 }; // nothing moves, so nothing is written
    }
  }
  moveReferences(book, main, new Watch(row - 1), () => {});
  return found;
}

/** Applies `map` to the whole workbook. The caller has made sure that the file is compatible. */
export function moveRows(book: Workbook, main: Sheet, map: RowMap): void {
  if (!map.moves) return;
  if (map.lastAfter >= MAX_ROW) throw new Error("The sheet is full");
  main.unshareFormulas();
  moveReferences(book, main, map, (what) => {
    // Every read refuses such a file, so a save never meets one; stop rather than damage it.
    throw new Error(`Cannot move rows: the file contains ${what}`);
  });
  moveCells(main, map);
  book.dropCalcChain();
}
