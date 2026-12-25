// Every part that may refer to the rows of the main tab (excel LLD §5). The
// check and the move are one walk, so nothing is moved that was not checked.
import { address } from "./a1";
import { moveComments } from "./comments";
import { shiftFormula } from "./formula";
import { mapFormula, sameTab, type Target } from "./ref-map";
import { filters, links, merges, rules } from "./ref-lists";
import {
  charts,
  names,
  objects,
  pivotOutput,
  pivots,
  tables,
} from "./ref-parts";
import { refuseFormula, type Refusal, type Walk } from "./ref-walk";
import type { RowMap } from "./row-map";
import type { Sheet } from "./sheet";
import { tidyList } from "./sheet-parts";
import type { Tab, Workbook } from "./workbook";
import { attr, child, setText, textOf } from "./xml";

export { RANK, type Refusal } from "./ref-walk";

function cellFormulas(walk: Walk, tab: Tab, sheet: Sheet): void {
  const masters = new Map<string, { text: string; row: number; col: number }>();
  const changed: { row: number; col: number; text: string }[] = [];
  let shared = false;
  const onMain = tab.name === walk.main;
  for (const row of sheet.rowNumbers())
    for (const col of sheet.cells(row).keys()) {
      const f = sheet.formulaElement(row, col);
      if (!f) continue;
      let text = textOf(f);
      const type = attr(f, "t");
      if (type === "shared") {
        const si = attr(f, "si") ?? "";
        if (attr(f, "ref") !== undefined) masters.set(si, { text, row, col });
        const master = masters.get(si);
        if (!master) continue;
        text = shiftFormula(master.text, row - master.row, col - master.col);
      }
      const made = mapFormula(text, walk, {
        home: tab.name,
        relative: "cell",
      });
      if (made.problem)
        refuseFormula(walk, made.problem, tab.name, address(row, col));
      if (made.text !== text) {
        changed.push({ row, col, text: made.text });
        if (type === "shared") shared = true;
      }
    }
  if (!walk.apply) return;
  if (onMain || shared) sheet.expandShared();
  for (const { row, col, text } of changed) {
    sheet.ownRow(row);
    const f = sheet.formulaElement(row, col);
    // The cell's saved result is of the old formula text, but of the same jobs.
    if (f) setText(f, text);
  }
}

function target(wb: Workbook, main: string, map: RowMap): Target {
  const at = (name: string) => wb.tabs.findIndex((t) => sameTab(t.name, name));
  return {
    map,
    main,
    spans(first, last) {
      const [a, b, m] = [at(first), at(last), at(main)];
      return Math.min(a, b) <= m && m <= Math.max(a, b);
    },
  };
}

function walkAll(
  wb: Workbook,
  main: string,
  map: RowMap,
  apply: boolean,
): Refusal[] {
  const walk: Walk = { ...target(wb, main, map), wb, apply, refusals: [] };
  for (const tab of wb.tabs) {
    const sheet = wb.sheet(tab.name);
    cellFormulas(walk, tab, sheet);
    const { root } = sheet;
    let changed = rules(walk, tab.name, root);
    if (links(walk, tab.name, root)) changed = true;
    if (objects(walk, tab, root)) changed = true;
    if (tab.name === main) {
      if (merges(walk, root)) changed = true;
      if (filters(walk, root)) changed = true;
      pivotOutput(walk, tab);
      for (const list of ["hyperlinks", "dataValidations"]) {
        const found = child(root, list);
        if (found && changed) tidyList(root, found);
      }
    }
    if (changed) sheet.touch();
    tables(walk, tab);
  }
  names(walk);
  charts(walk);
  pivots(walk);
  return walk.refusals;
}

/** What can't follow its jobs, whatever the next change: nothing is changed. */
export function checkReferences(
  wb: Workbook,
  main: string,
  last: number,
): Refusal[] {
  const order = Array.from({ length: last - 1 }, (_, i) => i + 2);
  return walkAll(wb, main, { last, order }, false);
}

/** Rewrites every reference for a change; the rows themselves move after. */
export function moveReferences(wb: Workbook, main: string, map: RowMap): void {
  walkAll(wb, main, map, true);
  moveComments(wb, main, map);
}
