/** A row deleted or inserted as Excel does it (excel LLD §6.4). */
import { unsupported } from "./error";
import { LineMap } from "./line-map";
import { removal, RowEdits } from "./move-formulas";
import { checkStrays } from "./line/strays";
import { RowMover } from "./move-parts";
import { MAX_ROW, parseArea, parseCell, printArea, type Area } from "./refs";
import { GONE } from "./row-map";
import type { Workbook } from "./workbook";
import type { Worksheet } from "./worksheet";
import { setAttr, type Edit, type El } from "./xml";

export interface Tab {
  title: string;
  path: string;
}

/**
 * Deletes row `row` (from 1). Throws `OoxmlError` "unsupported" when the workbook has content
 * that cannot be kept right; the workbook is then half changed and must not be written.
 */
export function deleteLine(wb: Workbook, tab: Tab, row: number): void {
  change(wb, tab, LineMap.delete(row));
}

/** Makes room for a blank row at `row`; what was there and below moves down. Refuses alike. */
export function insertLine(wb: Workbook, tab: Tab, row: number): void {
  const map = LineMap.insert(row);
  for (const { number } of wb.sheet(tab.path).eachRow())
    if (number === MAX_ROW) throw unsupported(map.what.last);
  change(wb, tab, map);
}

function change(wb: Workbook, tab: Tab, map: LineMap): void {
  if (!Number.isInteger(map.row) || map.row < 1 || map.row > MAX_ROW)
    throw new Error(`no row ${map.row}`);
  if (wb.pkg.names().some((n) => /^_xmlsignatures\//i.test(n)))
    throw unsupported(map.what.signature);
  checkStrays(wb, tab, map);
  new RowMover(wb, tab, map).run();
  const sheet = wb.sheet(tab.path);
  sheet.editFrame(viewEdits(sheet.frame, map));
  for (const { path } of wb.tabs)
    if (path !== null && wb.sheet(path).changed) tidy(wb.sheet(path));
}

// ---- what names a row of the tab only to show or print it ----

function viewEdits(frame: El, map: LineMap): Edit[] {
  const edits: Edit[] = [];
  const dimension = frame.child("dimension");
  const area = parseArea(dimension?.attr("ref") ?? "");
  if (dimension && area) {
    const next = map.mapSpan(area);
    const ref = next === GONE ? "A1" : printArea({ ...area, ...next });
    if (ref !== printArea(area)) edits.push(setAttr(dimension, "ref", ref));
  }
  const custom = frame.child("customSheetViews")?.children ?? [];
  for (const view of [
    ...(frame.child("sheetViews")?.children ?? []),
    ...custom,
  ])
    viewRows(view, map, edits);
  // A custom view keeps breaks and a filter of its own.
  for (const holder of [frame, ...custom]) {
    const breaks = holder.child("rowBreaks");
    if (breaks) pageBreaks(breaks, map, edits);
  }
  for (const view of custom) {
    const filter = view.child("autoFilter");
    if (filter) new RowEdits(map).list(filter, edits, false);
  }
  return edits;
}

/** A cell the view shows or has selected: rows below the line move, its own place stays. */
const shown = (row: number, map: LineMap): number => {
  if (row <= map.row) return row;
  return map.mapRow(row);
};

const shownCell = (ref: string, to: (row: number) => number): string => {
  const at = parseCell(ref);
  if (at === null) return ref;
  const row = to(at.row);
  return printArea({ top: row, bottom: row, left: at.col, right: at.col });
};

const shownArea = (ref: string, map: LineMap): string => {
  const a: Area | null = parseArea(ref);
  if (a === null || a.bottom >= MAX_ROW) return ref;
  return printArea({
    ...a,
    top: shown(a.top, map),
    bottom: shown(a.bottom, map),
  });
};

function viewRows(view: El, map: LineMap, edits: Edit[]): void {
  const set = (el: El, name: string, fn: (value: string) => string): void => {
    const value = el.attr(name);
    if (value === undefined) return;
    const next = fn(value);
    if (next !== value) edits.push(setAttr(el, name, next));
  };
  set(view, "topLeftCell", (v) => shownCell(v, (r) => shown(r, map)));
  const pane = view.child("pane");
  const frozen = pane?.attr("state")?.startsWith("frozen") === true;
  const first = parseCell(view.attr("topLeftCell") ?? "")?.row ?? 1;
  const rows = Number(pane?.attr("ySplit") ?? 0);
  const inFrozen = frozen && map.row >= first && map.row < first + rows;
  const left = inFrozen ? rows + (map.insert ? 1 : -1) : rows;
  // The last frozen row went: no line is left to split at.
  const unsplit = inFrozen && left === 0;
  const across = unsplit && Number(pane?.attr("xSplit") ?? 0) > 0;
  if (pane && unsplit && !across) edits.push(removal(pane));
  else if (pane) {
    if (unsplit) {
      edits.push(setAttr(pane, "ySplit", undefined));
      set(pane, "activePane", () => "topRight");
    } else if (inFrozen) set(pane, "ySplit", () => String(left));
    // With rows frozen above it, the pane below starts where the split now is.
    set(pane, "topLeftCell", (v) =>
      shownCell(v, (r) =>
        inFrozen && r >= map.row ? map.mapRow(r) : shown(r, map),
      ),
    );
  }
  const selections = view.all("selection");
  const kept = unsplit ? merged(selections, across) : null;
  for (const selection of selections) {
    if (kept) {
      const to = kept.get(selection);
      if (to === undefined) {
        edits.push(removal(selection));
        continue;
      }
      if (to !== selection.attr("pane"))
        edits.push(setAttr(selection, "pane", to ?? undefined));
    }
    set(selection, "activeCell", (v) => shownCell(v, (r) => shown(r, map)));
    set(selection, "sqref", (v) =>
      v
        .split(" ")
        .map((a) => shownArea(a, map))
        .join(" "),
    );
  }
}

/**
 * The selections that stay when the frozen rows go, with their new pane: one for each pane, the
 * lower one's where two meet. Null is the pane that needs no name.
 */
function merged(
  selections: readonly El[],
  across: boolean,
): Map<El, string | null> {
  const lower = (s: El): number =>
    s.attr("pane")?.startsWith("bottom") ? 0 : 1;
  const out = new Map<El, string | null>();
  const taken = new Set<string | null>();
  for (const s of [...selections].sort((a, b) => lower(a) - lower(b))) {
    const at = s.attr("pane");
    const to =
      across && (at === "topRight" || at === "bottomRight") ? "topRight" : null;
    if (taken.has(to)) continue;
    taken.add(to);
    out.set(s, to);
  }
  return out;
}

/** A manual page break after row `id` stays after the same row. */
function pageBreaks(block: El, map: LineMap, edits: Edit[]): void {
  const manualOne = (b: El): boolean => b.attr("man") === "1";
  const taken = new Set<number>();
  const gone: El[] = [];
  // Where two come together, the one made by hand stays.
  const byHandFirst = [...block.children].sort(
    (a, b) => Number(manualOne(b)) - Number(manualOne(a)),
  );
  for (const brk of byHandFirst) {
    const id = Number(brk.attr("id") ?? 0);
    const next = id < map.row ? id : id + (map.insert ? 1 : -1);
    if (next < 1 || taken.has(next)) gone.push(brk);
    else if (next !== id) edits.push(setAttr(brk, "id", String(next)));
    taken.add(next);
  }
  if (gone.length === 0) return;
  edits.push(...gone.map(removal));
  const manual = gone.filter(manualOne).length;
  for (const [name, less] of [
    ["count", gone.length],
    ["manualBreakCount", manual],
  ] as const) {
    const count = block.attr(name);
    if (count !== undefined)
      edits.push(setAttr(block, name, String(Number(count) - less)));
  }
}

// ---- what is left empty ----

/** Lists that may not stay empty. */
const HOLDERS = new Set(
  (
    "mergeCells hyperlinks conditionalFormatting dataValidations ignoredErrors " +
    "protectedRanges cellWatches rowBreaks sortState sparklines sparklineGroup " +
    "sparklineGroups conditionalFormattings extLst"
  ).split(" "),
);
const COUNTED = new Set(["mergeCells", "dataValidations"]);

const empty = (el: El): boolean => {
  if (el.name === "sortState") return el.child("sortCondition") === undefined;
  if (el.name === "sparklineGroup") return el.child("sparklines") === undefined;
  return el.children.length === 0 && el.text.trim() === "";
};

/** Takes out lists that lost everything, counts the others, and numbers split rules apart. */
function tidy(sheet: Worksheet): void {
  for (;;) {
    const edits: Edit[] = [];
    const visit = (el: El, parent: string): void => {
      // `ext` is also the name of a size in drawings, which has no content either.
      const holds =
        HOLDERS.has(el.name) || (el.name === "ext" && parent === "extLst");
      if (holds && empty(el)) {
        edits.push(removal(el));
        return;
      }
      if (
        COUNTED.has(el.name) &&
        el.attr("count") !== undefined &&
        Number(el.attr("count")) !== el.children.length
      )
        edits.push(setAttr(el, "count", String(el.children.length)));
      for (const child of el.children) visit(child, el.name);
    };
    for (const block of sheet.frame.children) visit(block, "worksheet");
    if (edits.length === 0) break;
    sheet.editFrame(edits);
  }
  renumber(sheet);
}

/** Copies of a split rule share a priority: all are numbered again in the order they had. */
function renumber(sheet: Worksheet): void {
  const rules = [...sheet.frame.descendants()].filter(
    (el) => el.name === "cfRule" && el.attr("priority") !== undefined,
  );
  const of = (el: El): number => Number(el.attr("priority"));
  if (new Set(rules.map(of)).size === rules.length) return;
  sheet.editFrame(
    [...rules]
      .sort((a, b) => of(a) - of(b))
      .map((el, i) => setAttr(el, "priority", String(i + 1))),
  );
}
