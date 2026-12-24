// The parts outside the worksheets that point at rows: names, charts, pivot
// tables and tables.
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
  parseXml,
  serializeDocument,
  setAttr,
  setText,
  textOf,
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

export function charts(walk: Walk): void {
  for (const part of partsOfType(walk.wb, "chart", "chartEx"))
    inPart(walk, part, (root) => {
      let changed = false;
      for (const name of ["f", "sqref"])
        for (const e of descendants(root, name)) {
          const text = textOf(e);
          const made = mapFormula(text, walk, { home: "", relative: "cell" });
          if (made.problem) refuse(walk, "object", `a chart that uses ${some}`);
          if (made.text !== text) {
            if (walk.apply) setText(e, made.text);
            changed = true;
          }
        }
      return changed;
    });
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
