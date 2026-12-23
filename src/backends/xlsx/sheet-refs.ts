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
  newText,
  setAttr,
  setChildren,
  textOf,
  type XmlElement,
} from "./xml";
import { isOurFormula } from "@/tracker/formulas";
import { expandSharedFormulas } from "./shared-formulas";
import {
  refersToSheet,
  RowMap,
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

function formulaTexts(rule: XmlElement): string[] {
  return rule.children.flatMap((c) =>
    c.kind === "el" &&
    (c.name === "formula" ||
      c.name.endsWith(":formula") ||
      c.name === "formula1" ||
      c.name === "formula2")
      ? [textOf(c)]
      : [],
  );
}

/** A user's rule formula must not refer to the tracker's rows: it cannot be moved with them. */
function refuseRowRefs(
  texts: readonly string[],
  target: string,
  own: boolean,
): void {
  for (const t of texts) {
    if (refersToSheet(t, target, own))
      throw new UnsafeRows("a rule that refers to rows that move");
  }
}

/** The user's conditional formats and validations of a sheet (not ours), with their formulas. */
function userRules(
  sheet: XmlElement,
): { el: XmlElement; formulas: string[] }[] {
  const out: { el: XmlElement; formulas: string[] }[] = [];
  for (const cf of elementChildren(sheet, "conditionalFormatting")) {
    for (const rule of elementChildren(cf, "cfRule")) {
      const formulas = formulaTexts(rule);
      if (formulas.some(isOurFormula)) continue;
      out.push({ el: cf, formulas });
    }
  }
  const dvs = childElement(sheet, "dataValidations");
  if (dvs !== undefined) {
    for (const dv of elementChildren(dvs, "dataValidation"))
      out.push({ el: dv, formulas: formulaTexts(dv) });
  }
  return out;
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
  for (const { el, formulas } of userRules(sheet)) {
    refuseRowRefs(formulas, target, true);
    const sqref = attr(el, "sqref");
    if (sqref !== undefined) setAttr(el, "sqref", shiftSqref(sqref, map));
  }
}

/** Refuses a sheet whose own rules refer to the tracker's rows (other tabs' formulas are shifted instead). */
export function refuseRulesOn(sheet: XmlElement, target: string): void {
  for (const { formulas } of userRules(sheet))
    refuseRowRefs(formulas, target, false);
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

/** The VML text with its row numbers (x:Row, and the rows of x:Anchor) mapped. */
export function shiftVml(text: string, map: RowMap): string {
  return text
    .replace(
      /<x:Row>(\d+)<\/x:Row>/g,
      (_m, n: string) => `<x:Row>${map.row(Number(n) + 1) - 1}</x:Row>`,
    )
    .replace(/<x:Anchor>([^<]*)<\/x:Anchor>/g, (_m, body: string) => {
      const parts = body.split(",");
      for (const i of [2, 6]) {
        const p = parts[i];
        if (p !== undefined)
          parts[i] = p.replace(
            /\d+/,
            String(map.row(Number(p.trim()) + 1) - 1),
          );
      }
      return `<x:Anchor>${parts.join(",")}</x:Anchor>`;
    });
}
