/**
 * What refers to the tracker's rows outside its cells: merged ranges,
 * hyperlinks, filters, the user's own rules, comments, and formulas on the
 * other tabs. Used when rows move; each is kept on the same job or the file
 * is refused (excel PRD §5, §4.4).
 */
import {
  attr,
  childElement,
  elementChildren,
  localName,
  newText,
  setAttr,
  setChildren,
  textOf,
  type XmlElement,
} from "./xml";
import { isOurFormula } from "@/tracker/formulas";
import { expandSharedFormulas } from "./shared-formulas";
import {
  moveFormulaRows,
  parseCell,
  refersToSheet,
  RowMap,
  rowRefsOf,
  shiftFormula,
  shiftRef,
  shiftSqref,
  UnsafeRows,
} from "./refs";
import { sheetDataOf } from "./sheet-read";
import {
  Package,
  REL_COMMENTS,
  REL_THREADED_COMMENTS,
  REL_VML,
  parseRels,
  relsPathOf,
  resolvePart,
} from "./package";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

/** Each `ref` attribute of the named child elements, shifted. */
function shiftRefAttrs(
  parent: XmlElement | undefined,
  child: string,
  map: RowMap,
): void {
  if (parent === undefined) return;
  for (const el of elementChildren(parent, child)) {
    const ref = attr(el, "ref");
    if (ref !== undefined) setAttr(el, "ref", shiftRef(ref, map));
  }
}

function cfRules(cf: XmlElement): XmlElement[] {
  return elementChildren(cf, "cfRule");
}

/** The formula elements of a rule (a cfRule's formula, or a validation's formula1 and formula2). */
function formulaEls(rule: XmlElement): XmlElement[] {
  return rule.children.flatMap((c) =>
    c.kind === "el" &&
    (c.name === "formula" ||
      c.name.endsWith(":formula") ||
      c.name === "formula1" ||
      c.name === "formula2")
      ? [c]
      : [],
  );
}

function formulaTexts(rule: XmlElement): string[] {
  return formulaEls(rule).map(textOf);
}

/** Replaces the text of each formula element by `map(text)`, where it changes. */
function mapFormulaEls(
  els: readonly XmlElement[],
  map: (t: string) => string,
): void {
  for (const el of els) {
    const text = textOf(el);
    const next = map(text);
    if (next !== text) setChildren(el, [newText(next)]);
  }
}

/** A user's range: a conditional format or a validation, its range and the formulas of its rules. */
interface UserRange {
  /** The range (sqref); undefined when the element has none. */
  sqref: string | undefined;
  /** A conditional format: its formulas may stay with their position (see keepsPosition). */
  conditional: boolean;
  formulas: string[];
  setSqref: (next: string) => void;
  mapFormulas: (map: (text: string) => string) => void;
}

/** The row parts of a reference: each row it names, and whether that row is absolute. */
function rowPartsOf(ref: string): { row: number; abs: boolean }[] {
  return ref.split(":").flatMap((p) => {
    const cell = parseCell(p);
    if (cell !== null) return [{ row: cell.row, abs: cell.rowAbs }];
    const m = /^(\$?)(\d+)$/.exec(p);
    return m === null ? [] : [{ row: Number(m[2]), abs: m[1] === "$" }];
  });
}

/**
 * True when a conditional format keeps its position as its rows move: every row reference to the sheet is
 * relative and names the top row of the format's first range (excel PRD M8). Such a rule stays where it is,
 * and each row evaluates it against its own data.
 */
function keepsPosition(
  sqref: string | undefined,
  formulas: readonly string[],
  target: string,
): boolean {
  const first = (sqref ?? "").split(/\s+/).find((s) => s !== "");
  const rows = first === undefined ? [] : rowPartsOf(first).map((p) => p.row);
  if (rows.length === 0) return false;
  const top = Math.min(...rows);
  return formulas.every((text) =>
    rowRefsOf(text, target, true).every((ref) =>
      rowPartsOf(ref).every((p) => !p.abs && p.row === top),
    ),
  );
}

/** The top row of a sqref's first range, or undefined when it names no row. */
function topRowOf(sqref: string | undefined): number | undefined {
  const first = (sqref ?? "").split(/\s+/).find((s) => s !== "");
  const rows = first === undefined ? [] : rowPartsOf(first).map((p) => p.row);
  return rows.length === 0 ? undefined : Math.min(...rows);
}

/** Every element below `el`, in document order. */
function descendants(el: XmlElement): XmlElement[] {
  return elementChildren(el).flatMap((c) => [c, ...descendants(c)]);
}

/**
 * The conditional formats and validations of the worksheet's extension list (x14): their range is an
 * `xm:sqref` child and their formulas are `xm:f` elements.
 */
function extensionRanges(sheet: XmlElement): UserRange[] {
  const ext = childElement(sheet, "extLst");
  if (ext === undefined) return [];
  const out: UserRange[] = [];
  for (const el of descendants(ext)) {
    const kind = localName(el.name);
    if (kind !== "conditionalFormatting" && kind !== "dataValidation") continue;
    const sq = elementChildren(el, "sqref")[0];
    if (sq === undefined) continue;
    out.push({
      sqref: textOf(sq),
      conditional: kind === "conditionalFormatting",
      formulas: descendants(el)
        .filter((c) => localName(c.name) === "f")
        .map(textOf),
      setSqref: (next) => setChildren(sq, [newText(next)]),
      mapFormulas: (map) =>
        mapFormulaEls(
          descendants(el).filter((c) => localName(c.name) === "f"),
          map,
        ),
    });
  }
  return out;
}

/** The user's conditional formats and validations of a sheet (not ours), one entry per range. */
function userRanges(sheet: XmlElement): UserRange[] {
  const out: UserRange[] = [];
  for (const cf of elementChildren(sheet, "conditionalFormatting")) {
    const rules = cfRules(cf).filter(
      (rule) => !formulaTexts(rule).some(isOurFormula),
    );
    if (rules.length === 0) continue;
    out.push({
      sqref: attr(cf, "sqref"),
      conditional: true,
      formulas: rules.flatMap(formulaTexts),
      setSqref: (next) => setAttr(cf, "sqref", next),
      mapFormulas: (map) => mapFormulaEls(rules.flatMap(formulaEls), map),
    });
  }
  const dvs = childElement(sheet, "dataValidations");
  if (dvs !== undefined) {
    for (const dv of elementChildren(dvs, "dataValidation")) {
      out.push({
        sqref: attr(dv, "sqref"),
        conditional: false,
        formulas: formulaTexts(dv),
        setSqref: (next) => setAttr(dv, "sqref", next),
        mapFormulas: (map) => mapFormulaEls(formulaEls(dv), map),
      });
    }
  }
  return [...out, ...extensionRanges(sheet)];
}

/** Shifts a sheet's own structures (merges, hyperlinks, filters, user sqrefs) for moved rows of `target`. */
export function remapSheetStructure(
  sheet: XmlElement,
  map: RowMap,
  target: string,
): void {
  shiftRefAttrs(childElement(sheet, "mergeCells"), "mergeCell", map);
  shiftRefAttrs(childElement(sheet, "hyperlinks"), "hyperlink", map);
  const filter = childElement(sheet, "autoFilter");
  if (filter !== undefined) {
    shiftRefAttrs(sheet, "autoFilter", map);
    shiftRefAttrs(filter, "sortState", map);
  }
  for (const range of userRanges(sheet)) {
    const refersToRows = range.formulas.some(
      (text) => rowRefsOf(text, target, true).length > 0,
    );
    if (!refersToRows) {
      if (range.sqref !== undefined)
        range.setSqref(shiftSqref(range.sqref, map));
      continue;
    }
    if (
      !range.conditional ||
      !keepsPosition(range.sqref, range.formulas, target)
    )
      throw new UnsafeRows("a rule that refers to rows that move");
    // The range moves with its rows. Its formula is relative to the range's top row, so it moves by the same
    // number of rows as that top row: a rule over the whole table keeps its formula, a rule on one job's row follows
    // the job.
    const oldTop = topRowOf(range.sqref) ?? 0;
    const next = shiftSqref(range.sqref ?? "", map);
    const dRow = (topRowOf(next) ?? oldTop) - oldTop;
    range.setSqref(next);
    range.mapFormulas((text) => moveFormulaRows(text, target, true, dRow));
  }
}

/** Refuses a sheet whose own rules refer to the tracker's rows (other tabs' formulas are shifted instead). */
export function refuseRulesOn(sheet: XmlElement, target: string): void {
  for (const range of userRanges(sheet)) {
    if (range.formulas.some((text) => refersToSheet(text, target, false)))
      throw new UnsafeRows("a rule that refers to rows that move");
  }
}

/** Shifts the references to the tracker's rows in the formulas of a sheet other than the tracker's. */
export function shiftOtherSheet(
  sheet: XmlElement,
  map: RowMap,
  target: string,
): void {
  const data = sheetDataOf(sheet);
  if (data === undefined) return;
  expandSharedFormulas(data, (text) => refersToSheet(text, target, false));
  for (const row of elementChildren(data, "row")) {
    for (const cell of elementChildren(row, "c")) {
      const f = childElement(cell, "f");
      if (f === undefined) continue;
      const text = textOf(f);
      if (text === "") continue;
      const next = shiftFormula(text, target, false, map);
      if (next !== text) setChildren(f, [newText(next)]);
    }
  }
}

/** Comments and threaded comments of a sheet follow their rows; so do the anchors of the legacy drawing. */
export function remapComments(
  pkg: Package,
  sheetPart: string,
  map: RowMap,
): void {
  const rels = pkg.xml(relsPathOf(sheetPart));
  if (rels === undefined) return;
  for (const rel of parseRels(rels)) {
    const part = resolvePart(sheetPart, rel.target);
    if (rel.type === REL_COMMENTS || rel.type === REL_THREADED_COMMENTS) {
      const doc = pkg.xml(part);
      if (doc === undefined) continue;
      const list =
        rel.type === REL_COMMENTS
          ? childElement(doc.root, "commentList")
          : doc.root;
      const tag = rel.type === REL_COMMENTS ? "comment" : "threadedComment";
      for (const el of list === undefined ? [] : elementChildren(list, tag)) {
        const ref = attr(el, "ref");
        if (ref !== undefined) setAttr(el, "ref", shiftRef(ref, map));
      }
    } else if (rel.type === REL_VML) {
      const bytes = pkg.bytes(part);
      if (bytes === undefined) continue;
      const text = DECODER.decode(bytes);
      const next = shiftVml(text, map);
      if (next !== text) pkg.put(part, ENCODER.encode(next));
    }
  }
}

/**
 * The VML text with each note moved with its cell: the note's row (x:Row) is mapped, and its anchor (the box
 * from the top row to the bottom row, x:Anchor) moves by the same number of rows, so the box keeps its shape.
 */
export function shiftVml(text: string, map: RowMap): string {
  return text.replace(
    /<x:ClientData\b[^>]*>[\s\S]*?<\/x:ClientData>/g,
    (block) => {
      const row = /<x:Row>(\d+)<\/x:Row>/.exec(block);
      if (row === null) return block;
      const old = Number(row[1]) + 1;
      const delta = map.row(old) - old;
      return block
        .replace(
          /<x:Row>(\d+)<\/x:Row>/,
          (_m, n: string) => `<x:Row>${Number(n) + delta}</x:Row>`,
        )
        .replace(/<x:Anchor>([^<]*)<\/x:Anchor>/, (_m, body: string) => {
          const parts = body.split(",");
          for (const i of [2, 6]) {
            const p = parts[i];
            if (p !== undefined)
              parts[i] = p.replace(
                /\d+/,
                String(Math.max(0, Number(p.trim()) + delta)),
              );
          }
          return `<x:Anchor>${parts.join(",")}</x:Anchor>`;
        });
    },
  );
}
