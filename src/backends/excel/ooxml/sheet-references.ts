/** The references a worksheet's own XML holds (excel LLD §4). */
import { MAX_ROW, parseRange, shiftFormula } from "./refs";
import { SOME_JOBS, unkept, type Rewriting } from "./rewriting";
import { formulaCellsOf } from "./shared-formulas";
import type { Sheet } from "./sheet";
import {
  attr,
  child,
  childrenOf,
  descendants,
  localName,
  textOf,
  type XmlElement,
} from "./xml";

function cells(r: Rewriting, sheet: Sheet): void {
  const own = r.isMoving(sheet.title);
  // A shared text with nothing that can fail needs no look at each of its cells.
  const harmless = new Map<string, boolean>();
  for (const { f, shared } of formulaCellsOf(sheet)) {
    const type = attr(f, "t");
    if (own && type === "dataTable") unkept("a data table");
    if (own && type === "array") {
      const ref = attr(f, "ref") ?? "";
      const range = parseRange(ref);
      if (
        range &&
        (range.top !== range.bottom || range.left !== range.right) &&
        range.top <= r.move.lastJob
      )
        unkept("an array formula over several rows");
      r.attribute(sheet.path, f, "ref", (v) => r.range(v, "block"));
    }
    if (!shared) {
      r.content(sheet.path, f, (text) => r.formula(text, sheet.title));
      continue;
    }
    // In a real pass the groups that reach the moving tab are written out before.
    if (!r.dry) continue;
    let skip = harmless.get(shared.si);
    if (skip === undefined) {
      skip = !/[:"'[]/.test(shared.text);
      harmless.set(shared.si, skip);
    }
    if (!skip)
      r.formula(
        shiftFormula(shared.text, shared.rows, shared.cols),
        sheet.title,
      );
  }
}

const FORMULA_ELEMENTS = ["formula", "formula1", "formula2", "f"];

const ranges = (sqref: string) =>
  sqref
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => parseRange(part));

const topOf = (sqref: string) =>
  Math.min(...ranges(sqref).map((range) => range?.top ?? 1));

/** A colour rule block or a dropdown, in the plain or the x14 form. */
function ruleBlock(r: Rewriting, sheet: Sheet, block: XmlElement): void {
  const own = r.isMoving(sheet.title);
  const holder = child(block, "sqref");
  const before = holder ? textOf(holder) : (attr(block, "sqref") ?? "");
  if (!before.trim()) return;
  const after = own ? r.sqref(before) : before;
  const parts = ranges(before);
  const { lastJob } = r.move;
  const anchor = {
    from: topOf(before),
    to: topOf(after),
    rows:
      Math.max(...parts.map((p) => p?.bottom ?? MAX_ROW)) - topOf(before) + 1,
    split:
      own &&
      parts.some(
        (p) =>
          p !== null &&
          p.top <= lastJob &&
          p.bottom >= 2 &&
          !(p.top <= 2 && p.bottom >= lastJob),
      ),
  };
  const rule = (text: string) => r.rule(text, sheet.title, anchor);
  for (const el of [block, ...allElements(block)]) {
    if (FORMULA_ELEMENTS.includes(localName(el)) && !childrenOf(el).length)
      r.content(sheet.path, el, rule);
    if (localName(el) === "cfvo") r.attribute(sheet.path, el, "val", rule);
  }
  if (after === before) return;
  if (holder) r.setText(sheet.path, holder, after);
  else r.setAttr(sheet.path, block, "sqref", after);
}

function allElements(el: XmlElement): XmlElement[] {
  return childrenOf(el).flatMap((c) => [c, ...allElements(c)]);
}

const nested = (el: XmlElement | undefined, name: string) =>
  el ? childrenOf(el, name) : [];

/** Elements whose `sqref` attribute only says which cells something applies to. */
function sqrefHolders(root: XmlElement): XmlElement[] {
  return [
    ...nested(child(root, "protectedRanges"), "protectedRange"),
    ...nested(child(root, "ignoredErrors"), "ignoredError"),
    ...childrenOf(root, "scenarios"),
  ];
}

function extensions(r: Rewriting, sheet: Sheet, list: XmlElement): void {
  const own = r.isMoving(sheet.title);
  const formula = (el: XmlElement) =>
    r.content(sheet.path, el, (text) => r.formula(text, sheet.title));
  const sqref = (el: XmlElement) => {
    if (own) r.content(sheet.path, el, (text) => r.sqref(text));
  };
  for (const el of allElements(list)) {
    const name = localName(el);
    if (name === "conditionalFormatting" || name === "dataValidation") {
      if (child(el, "sqref")) ruleBlock(r, sheet, el);
    } else if (name === "sparklineGroup") {
      for (const f of childrenOf(el, "f")) formula(f);
      for (const line of descendants(el, "sparkline")) {
        for (const f of childrenOf(line, "f")) formula(f);
        for (const at of childrenOf(line, "sqref")) sqref(at);
      }
    } else if (name === "protectedRange" || name === "ignoredError") {
      for (const at of childrenOf(el, "sqref")) sqref(at);
    }
  }
}

/** A control's linked cell is written in several parts, so one that would have to move is not kept. */
export function checkControl(r: Rewriting, text: string, home: string): void {
  const moves = r
    .movingRefs(text, home)
    .some((t) => t.ends.some((end) => end.row && end.row.row > 1));
  if (moves) unkept(SOME_JOBS);
}

export function sheetReferences(r: Rewriting, sheet: Sheet): void {
  const root = sheet.peek();
  const { path, title } = sheet;
  const own = r.isMoving(title);
  cells(r, sheet);

  for (const block of childrenOf(root, "conditionalFormatting"))
    ruleBlock(r, sheet, block);
  for (const block of nested(child(root, "dataValidations"), "dataValidation"))
    ruleBlock(r, sheet, block);

  for (const link of nested(child(root, "hyperlinks"), "hyperlink")) {
    if (own) r.attribute(path, link, "ref", (v) => r.range(v, "link"));
    r.attribute(path, link, "location", (v) => r.formula(v, title));
  }
  const consolidate = child(root, "dataConsolidate");
  if (consolidate)
    for (const ref of descendants(consolidate, "dataRef"))
      if (r.isMoving(attr(ref, "sheet") ?? title))
        r.attribute(path, ref, "ref", (v) => r.range(v, "headed"));
  for (const el of descendants(root, "controlPr"))
    for (const name of ["linkedCell", "listFillRange"]) {
      const value = attr(el, name);
      if (value) checkControl(r, value, title);
    }

  const list = child(root, "extLst");
  if (list) extensions(r, sheet, list);
  if (!own) return;

  const filter = child(root, "autoFilter");
  for (const el of [filter, child(root, "sortState")]) {
    if (!el) continue;
    for (const part of [el, ...allElements(el)])
      r.attribute(path, part, "ref", (v) => r.range(v, "view"));
  }
  for (const merge of nested(child(root, "mergeCells"), "mergeCell"))
    r.attribute(path, merge, "ref", (v) => r.range(v, "block"));
  for (const el of sqrefHolders(root))
    r.attribute(path, el, "sqref", (v) => r.sqref(v));
  const oneCell = [
    ...nested(child(root, "cellWatches"), "cellWatch"),
    ...nested(child(root, "scenarios"), "scenario").flatMap((s) =>
      childrenOf(s, "inputCells"),
    ),
  ];
  for (const el of oneCell)
    r.attribute(path, el, "r", (v) => r.range(v, "link"));
}
