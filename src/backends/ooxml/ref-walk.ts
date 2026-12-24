// What the walk over a workbook's references shares (excel LLD §5).
import { mapFormula, type Context, type Problem, type Target } from "./ref-map";
import { areaText, parseArea } from "./a1";
import type { Workbook } from "./workbook";
import { setText, textOf, type XmlElement } from "./xml";

/** The words after "contains", with their place in the order of excel LLD §5. */
export interface Refusal {
  rank: number;
  words: string;
}

export const RANK = {
  formula: 1,
  name: 2,
  object: 3,
  merge: 4,
  array: 5,
  dataTable: 6,
  totals: 7,
  scenarios: 8,
  controls: 9,
  macros: 10,
  signature: 11,
  revisions: 12,
  tabs: 13,
  unknown: 14,
} as const;

export interface Walk extends Target {
  wb: Workbook;
  /** False: nothing is changed, refusals are only collected. */
  apply: boolean;
  refusals: Refusal[];
}

export const some = "only some of the job rows";

export function refuse(
  walk: Walk,
  rank: keyof typeof RANK,
  words: string,
): void {
  walk.refusals.push({ rank: RANK[rank], words });
}

export function refuseFormula(
  walk: Walk,
  problem: Problem,
  tab: string,
  cell: string,
): void {
  if (problem === "tabs")
    refuse(walk, "tabs", `a formula across several tabs (${tab}!${cell})`);
  else refuse(walk, "formula", `a formula that uses ${some} (${tab}!${cell})`);
}

export const isFilterName = (name: string): boolean =>
  name === "_xlnm._FilterDatabase" || name.endsWith(".wvu.FilterData");

/** The last job row once the change is made. */
const newLast = (walk: Walk): number =>
  walk.map.last + (walk.map.order.includes(null) ? 1 : 0);

/** A filter from row 1 ends at the last job row; any other stays. */
export function filterRef(walk: Walk, ref: string): string {
  const area = parseArea(ref.replace(/\$/g, ""));
  const last = newLast(walk);
  if (area.rows[0] !== 1 || last < 2) return ref;
  return areaText({ ...area, rows: [1, last] });
}

/** Rewrites one formula element under a rule's or a name's reading. */
export function formulaIn(
  walk: Walk,
  e: XmlElement,
  tab: string,
  cell: string,
  context: Context,
): boolean {
  const text = textOf(e);
  const made = mapFormula(text, walk, context);
  if (made.problem) refuseFormula(walk, made.problem, tab, cell);
  if (made.text === text || !walk.apply) return false;
  setText(e, made.text);
  return true;
}
