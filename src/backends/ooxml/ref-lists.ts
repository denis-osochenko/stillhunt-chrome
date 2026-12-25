// The lists a worksheet keeps beside its cells: rules, links, merges, filters.
import { address } from "./a1";
import { mapFormula, mapSqref } from "./ref-map";
import { filterRef, formulaIn, refuseFormula, type Walk } from "./ref-walk";
import { removeChild } from "./sheet-parts";
import {
  attr,
  child,
  clone,
  descendants,
  elements,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

/**
 * A conditional format or validation: its list of cells moves with the jobs
 * on the main tab, and its formulas follow the list's first cell.
 */
function rule(
  walk: Walk,
  tab: string,
  list: string,
  setList: (text: string) => void,
  formulas: XmlElement[],
): boolean {
  if (list.trim() === "") return false;
  const moved = mapSqref(
    list,
    tab === walk.main ? walk.map : { last: 1, order: [] },
  );
  let changed = false;
  if (moved.text !== list && walk.apply) {
    setList(moved.text);
    changed = true;
  }
  const cell = address(moved.anchor.row, moved.anchor.col);
  for (const f of formulas)
    if (
      formulaIn(walk, f, tab, cell, {
        home: tab,
        relative: {
          row: moved.anchor.row,
          by: moved.by,
          height: moved.height,
        },
      })
    )
      changed = true;
  return changed;
}

const formulasUnder = (e: XmlElement): XmlElement[] => [
  ...descendants(e, "formula"),
  ...descendants(e, "formula1"),
  ...descendants(e, "formula2"),
];

/** `cfvo`, colour scales and data bars, holds its formula in `val`. */
function thresholds(walk: Walk, tab: string, e: XmlElement): boolean {
  let changed = false;
  for (const cfvo of descendants(e, "cfvo")) {
    const value = attr(cfvo, "val");
    if (value === undefined) continue;
    const made = mapFormula(value, walk, { home: tab, relative: "stay" });
    if (made.problem) refuseFormula(walk, made.problem, tab, "A1");
    if (made.text !== value && walk.apply) {
      setAttr(cfvo, "val", made.text);
      changed = true;
    }
  }
  return changed;
}

/** The `sqref` attribute or `xm:sqref` child of an element. */
function sqrefOf(e: XmlElement): [string, (text: string) => void] {
  const own = child(e, "sqref");
  return own
    ? [textOf(own), (t) => void setText(own, t)]
    : [attr(e, "sqref") ?? "", (t) => void setAttr(e, "sqref", t)];
}

/** Conditional formats, validations and the lists beside them, `x14` forms included. */
export function rules(walk: Walk, tab: string, root: XmlElement): boolean {
  let changed = false;
  const onMain = tab === walk.main;
  for (const format of descendants(root, "conditionalFormatting")) {
    const [list, set] = sqrefOf(format);
    // x14 formulas are `xm:f` elements.
    const formulas = [...formulasUnder(format), ...descendants(format, "f")];
    if (rule(walk, tab, list, set, formulas)) changed = true;
    if (thresholds(walk, tab, format)) changed = true;
  }
  for (const validation of descendants(root, "dataValidation")) {
    const [list, set] = sqrefOf(validation);
    const x14 = descendants(validation, "f");
    const formulas = x14.length > 0 ? x14 : formulasUnder(validation);
    if (rule(walk, tab, list, set, formulas)) changed = true;
  }
  if (onMain)
    for (const name of ["ignoredError", "protectedRange"])
      for (const e of descendants(root, name)) {
        const [list, set] = sqrefOf(e);
        if (rule(walk, tab, list, set, [])) changed = true;
      }
  for (const sparkline of descendants(root, "sparkline")) {
    const [list, set] = sqrefOf(sparkline);
    if (onMain && rule(walk, tab, list, set, [])) changed = true;
    for (const f of elements(sparkline, "f"))
      if (formulaIn(walk, f, tab, list, { home: tab, relative: "cell" }))
        changed = true;
  }
  return changed;
}

/** One link per range, with the same target. */
export function links(walk: Walk, tab: string, root: XmlElement): boolean {
  const list = child(root, "hyperlinks");
  if (!list) return false;
  let changed = false;
  const next: XmlElement[] = [];
  for (const link of elements(list, "hyperlink")) {
    const location = attr(link, "location");
    if (location !== undefined) {
      const made = mapFormula(location, walk, { home: tab, relative: "cell" });
      if (made.problem)
        refuseFormula(walk, made.problem, tab, attr(link, "ref") ?? "A1");
      if (made.text !== location && walk.apply) {
        setAttr(link, "location", made.text);
        changed = true;
      }
    }
    const ref = attr(link, "ref");
    if (tab !== walk.main || ref === undefined || !walk.apply) {
      next.push(link);
      continue;
    }
    const { areas } = mapSqref(ref, walk.map);
    if (areas.join(" ") !== ref) changed = true;
    for (const [i, area] of areas.entries())
      next.push(setAttr(i === 0 ? link : clone(link), "ref", area));
  }
  if (changed) list.children = next;
  return changed;
}

/** Merged cells of one job's row move with it; taller ones are refused elsewhere. */
export function merges(walk: Walk, root: XmlElement): boolean {
  let changed = false;
  if (!walk.apply) return false;
  for (const merge of descendants(root, "mergeCell")) {
    const ref = attr(merge, "ref") ?? "";
    const { text } = mapSqref(ref, walk.map);
    if (text !== ref) {
      setAttr(merge, "ref", text);
      changed = true;
    }
  }
  return changed;
}

/** The filter of the main tab and of its saved views; never a refusal. */
export function filters(walk: Walk, root: XmlElement): boolean {
  if (!walk.apply) return false;
  let changed = false;
  for (const filter of descendants(root, "autoFilter")) {
    const ref = attr(filter, "ref");
    if (ref === undefined) continue;
    const next = filterRef(walk, ref);
    const sorted = descendants(filter, "sortState")[0];
    if (next === ref && !sorted) continue;
    setAttr(filter, "ref", next);
    if (sorted) removeChild(filter, sorted);
    changed = true;
  }
  // The order of the rows is ours.
  for (const sorted of elements(root, "sortState")) {
    removeChild(root, sorted);
    changed = true;
  }
  return changed;
}
