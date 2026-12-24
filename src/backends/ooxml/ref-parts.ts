// The parts outside the cells that point at rows: names, charts, tables, pivot
// tables, linked shapes and form controls.
import { areaText, parseArea } from "./a1";
import { mapFormula, sameTab, type Context } from "./ref-map";
import {
  filterRef,
  formulaIn,
  isFilterName,
  refuse,
  some,
  type Walk,
} from "./ref-walk";
import { mapRange } from "./row-map";
import { removeChild } from "./sheet-parts";
import type { Tab, Workbook } from "./workbook";
import {
  attr,
  child,
  descendants,
  escapeText,
  parseXml,
  serializeDocument,
  setAttr,
  setText,
  textOf,
  unescape,
  type XmlElement,
} from "./xml";

export function names(walk: Walk): void {
  for (const [at, name] of walk.wb.definedNames().entries()) {
    const context: Context = { home: "", relative: "stay" };
    if (isFilterName(name.name)) {
      if (!walk.apply) continue;
      const bang = name.value.lastIndexOf("!");
      const tab = name.value.slice(0, bang).replace(/^'|'$/g, "");
      if (!sameTab(tab.replace(/''/g, "'"), walk.main)) continue;
      const ref = name.value.slice(bang + 1);
      const next = filterRef(walk, ref);
      if (next === ref) continue;
      const absolute = next.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
      walk.wb.setNameValue(at, `${name.value.slice(0, bang + 1)}${absolute}`);
      continue;
    }
    // A print area describes a page.
    if (name.name === "_xlnm.Print_Area") continue;
    const made = mapFormula(name.value, walk, context);
    if (made.problem === "tabs")
      refuse(walk, "tabs", `a formula across several tabs (${name.name})`);
    else if (made.problem)
      refuse(
        walk,
        "name",
        `the named range “${name.name}”, which covers ${some}`,
      );
    if (made.text !== name.value && walk.apply)
      walk.wb.setNameValue(at, made.text);
  }
}

/** Rewrites one part when `change` says it altered it. */
function inPart(
  walk: Walk,
  part: string,
  change: (root: XmlElement) => boolean,
): void {
  const doc = parseXml(walk.wb.pkg.text(part));
  if (change(doc.root) && walk.apply)
    walk.wb.pkg.set(part, serializeDocument(doc));
}

/** The parts some relationship of these types points to. */
export function partsOfType(wb: Workbook, ...types: string[]): string[] {
  const { pkg } = wb;
  const out = new Set<string>();
  for (const source of ["", ...pkg.names()])
    for (const r of pkg.relationships(source))
      if (!r.external && types.includes(r.type) && pkg.has(r.target))
        out.add(r.target);
  return [...out];
}

/** A formula that is all of an object's value, at the new rows of its jobs. */
function linked(walk: Walk, text: string, home: string, what: string): string {
  const made = mapFormula(text, walk, { home, relative: "cell" });
  if (made.problem) refuse(walk, "object", `${what} that uses ${some}`);
  return made.text;
}

export function charts(walk: Walk): void {
  for (const part of partsOfType(walk.wb, "chart", "chartEx"))
    inPart(walk, part, (root) => {
      let changed = false;
      for (const name of ["f", "sqref"])
        for (const e of descendants(root, name)) {
          const text = textOf(e);
          const next = linked(walk, text, "", "a chart");
          if (next === text) continue;
          if (walk.apply) setText(e, next);
          changed = true;
        }
      return changed;
    });
}

function linkedAttrs(
  walk: Walk,
  e: XmlElement,
  attributes: readonly string[],
  home: string,
  what: string,
): boolean {
  let changed = false;
  for (const name of attributes) {
    const text = attr(e, name);
    if (!text) continue;
    const next = linked(walk, text, home, what);
    if (next === text) continue;
    if (walk.apply) setAttr(e, name, next);
    changed = true;
  }
  return changed;
}

const CONTROL = "a form control";

/** Old VML is not always XML, so a control's formulas are patched as text. */
function oldControls(walk: Walk, part: string, home: string): void {
  const text = walk.wb.pkg.text(part);
  const next = text.replace(
    /(<x:Fmla(?:Link|Range|Pict|Txbx|Group)>)([^<]*)/g,
    (all, open: string, value: string) => {
      const formula = unescape(value);
      const made = linked(walk, formula, home, CONTROL);
      return made === formula ? all : `${open}${escapeText(made)}`;
    },
  );
  if (next !== text && walk.apply) walk.wb.pkg.set(part, next);
}

/**
 * What is drawn on a tab and reads cells: linked shapes and pictures, and form
 * controls. True when the sheet's own XML changed.
 */
export function objects(walk: Walk, tab: Tab, sheet: XmlElement): boolean {
  const shape = "a linked shape or picture";
  for (const rel of walk.wb.pkg.relationships(tab.part)) {
    if (rel.external || !walk.wb.pkg.has(rel.target)) continue;
    if (rel.type === "vmlDrawing") oldControls(walk, rel.target, tab.name);
    else if (rel.type === "ctrlProp")
      inPart(walk, rel.target, (root) =>
        linkedAttrs(
          walk,
          root,
          ["fmlaLink", "fmlaRange", "fmlaTxbx", "fmlaGroup"],
          tab.name,
          CONTROL,
        ),
      );
    else if (rel.type === "drawing")
      inPart(walk, rel.target, (root) => {
        let changed = false;
        for (const [element, name] of [
          ["sp", "textlink"],
          ["cameraTool", "cellRange"],
        ] as const)
          for (const e of descendants(root, element))
            if (linkedAttrs(walk, e, [name], tab.name, shape)) changed = true;
        return changed;
      });
  }
  let changed = false;
  const cells = ["linkedCell", "listFillRange"];
  for (const e of descendants(sheet, "controlPr"))
    if (linkedAttrs(walk, e, cells, tab.name, CONTROL)) changed = true;
  return changed;
}

/** Moves a `ref` of the main tab; a range that can't follow is refused. */
function moveRef(walk: Walk, e: XmlElement, what: string): boolean {
  const ref = attr(e, "ref");
  if (ref === undefined) return false;
  const area = parseArea(ref);
  const range = mapRange(walk.map, ...area.rows);
  if (range === "split") {
    refuse(walk, "object", `${what} that uses ${some}`);
    return false;
  }
  const next = areaText({ ...area, rows: range.rows });
  if (next === ref || !walk.apply) return false;
  setAttr(e, "ref", next);
  return true;
}

export function pivots(walk: Walk): void {
  for (const part of partsOfType(walk.wb, "pivotCacheDefinition"))
    inPart(walk, part, (root) => {
      let changed = false;
      for (const source of [
        ...descendants(root, "worksheetSource"),
        ...descendants(root, "rangeSet"),
      ])
        if (sameTab(attr(source, "sheet") ?? "", walk.main))
          if (moveRef(walk, source, "a pivot table")) changed = true;
      return changed;
    });
}

/**
 * A pivot table is drawn where its `location` says: it can move down with the
 * rows below the jobs, and can't share a row with one.
 */
export function pivotOutput(walk: Walk, tab: Tab): void {
  for (const rel of walk.wb.pkg.relationships(tab.part)) {
    if (rel.type !== "pivotTable" || !walk.wb.pkg.has(rel.target)) continue;
    inPart(walk, rel.target, (root) => {
      const location = child(root, "location");
      const ref = location && attr(location, "ref");
      if (!location || !ref) return false;
      const [top, bottom] = parseArea(ref).rows;
      // Page fields stand above it, with an empty row between.
      const pages = Number(attr(location, "rowPageCount") ?? 0);
      const first = top - (pages > 0 ? pages + 1 : 0);
      if (bottom >= 2 && first <= walk.map.last) {
        refuse(walk, "object", "a pivot table beside the job rows");
        return false;
      }
      return moveRef(walk, location, "a pivot table");
    });
  }
}

export function tables(walk: Walk, tab: Tab): void {
  for (const rel of walk.wb.pkg.relationships(tab.part)) {
    if (rel.type !== "table" || !walk.wb.pkg.has(rel.target)) continue;
    inPart(walk, rel.target, (root) => {
      let changed = false;
      for (const f of descendants(root, "calculatedColumnFormula"))
        if (
          formulaIn(walk, f, tab.name, "A1", {
            home: tab.name,
            relative: "stay",
          })
        )
          changed = true;
      if (tab.name !== walk.main) return changed;
      if (Number(attr(root, "totalsRowCount") ?? 0) > 0)
        refuse(walk, "totals", "a table with a total row");
      if (moveRef(walk, root, "a table")) changed = true;
      const filter = child(root, "autoFilter");
      if (filter && moveRef(walk, filter, "a table")) changed = true;
      const sorted = child(root, "sortState");
      if (sorted && walk.apply) {
        removeChild(root, sorted);
        changed = true;
      }
      return changed;
    });
  }
}
