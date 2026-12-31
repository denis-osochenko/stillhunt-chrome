import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import type { LabelDef } from "@/tracker/types";
import * as ops from "../ops/table-ops";
import { tableDiff } from "../ops/table-diff";
import { SIDE_TITLES, type SideTab } from "../ops/tabs";
import type { SheetProperties } from "./mapping";
import {
  categoryFillRequests,
  categoryValidationRequest,
  headerStyleRequests,
  statusValidationRequest,
} from "./format-requests";
import { appendRowsRequest, writeRowsRequest } from "./requests";
import type { State } from "./sheet-state";

/** Requests for side-tab work, plus what it added; `State` is never mutated (see `withAdded`). */
export interface SideResult {
  requests: object[];
  /** A tab was added: the spreadsheet's tab list changed. */
  added: boolean;
  /** The tabs this result adds. */
  tabs: Partial<Record<SideTab, SheetProperties>>;
  /** The Categories seed is queued in `requests`. */
  categoriesSeeded: boolean;
}

const none = (): SideResult => ({
  requests: [],
  added: false,
  tabs: {},
  categoriesSeeded: false,
});

/** `state` with the tabs and seed flag of `results` applied (a new object). */
export function withAdded(state: State, ...results: SideResult[]): State {
  const tabs = { ...state.tabs };
  const sheetIds = new Set(state.sheetIds);
  let categoriesSeeded = state.categoriesSeeded;
  for (const r of results) {
    Object.assign(tabs, r.tabs);
    for (const sheet of Object.values(r.tabs)) sheetIds.add(sheet.sheetId);
    if (r.categoriesSeeded) categoriesSeeded = true;
  }
  return { ...state, tabs, sheetIds, categoriesSeeded };
}

/** Requests writing each cell of `after` whose trimmed text differs from `before`; other cells stay untouched. */
function tableDiffRequests(
  sheetId: number,
  before: Cell[][],
  after: Cell[][],
): object[] {
  return tableDiff(before, after).map((d) =>
    writeRowsRequest(sheetId, d.rowIndex, d.columnIndex, [[d.value]]),
  );
}

/** Writes a side tab's new table, adding the tab first when it is missing. */
export function sideTabRequests(
  state: State,
  tab: SideTab,
  after: Cell[][],
): SideResult {
  let sheet = state.tabs[tab];
  const res = none();
  if (sheet === undefined) {
    const sheetId = Math.max(0, ...state.sheetIds) + 1;
    sheet = {
      sheetId,
      title: SIDE_TITLES[tab],
    };
    res.tabs[tab] = sheet;
    res.requests.push({ addSheet: { properties: sheet } });
    res.added = true;
    res.requests.push(
      ...headerStyleRequests(sheet.sheetId, after[0]?.length || 1),
    );
  }
  res.requests.push(
    ...tableDiffRequests(sheet.sheetId, state.doc.tables[tab], after),
  );
  if (res.added && tab === "statuses") {
    // ONE_OF_RANGE is rejected while Categories is missing: add it first.
    if (state.tabs.categories === undefined) {
      const cats = seedCategoriesRequests(withAdded(state, res));
      res.requests.push(...cats.requests);
      Object.assign(res.tabs, cats.tabs);
      res.categoriesSeeded ||= cats.categoriesSeeded;
    }
    res.requests.push(categoryValidationRequest(sheet.sheetId));
  }
  return res;
}

/**
 * Adds the rows of `defs`. They are appended, not written to the rows after those that were read, so
 * that what another person adds meanwhile stays (any-status HLD §3.2). An empty tab gets all of
 * `after` that way. A missing tab, or one with nothing but spaces, is written from row 1.
 */
export function addStatusRequests(
  state: State,
  after: Cell[][],
  defs: readonly LabelDef[],
): SideResult {
  const sheet = state.tabs.statuses;
  const { statuses } = state.doc.tables;
  const empty = statuses.length === 0;
  if (sheet === undefined || (!empty && ops.isBlankTable(statuses)))
    return sideTabRequests(state, "statuses", after);
  const rows = empty ? after : defs.map((d) => [d.label, d.category]);
  const res = none();
  if (rows.length > 0)
    res.requests.push(appendRowsRequest(sheet.sheetId, rows));
  return res;
}

/** A missing or blank Statuses tab gets the seed labels; a header-only tab stays. */
export function seedStatusesRequests(state: State): SideResult {
  if (!ops.isBlankTable(state.doc.tables.statuses)) return none();
  return sideTabRequests(state, "statuses", statusesTable(SEED_LABELS));
}

/**
 * Colours are the user's fills, so only a missing or blank Categories tab is
 * written: seed names and meanings plus the seed fills. A header-only tab stays.
 */
export function seedCategoriesRequests(state: State): SideResult {
  if (state.categoriesSeeded || !ops.isBlankTable(state.doc.tables.categories))
    return none();
  const side = sideTabRequests(state, "categories", categoriesNamesTable());
  const sheet = (side.tabs.categories ??
    state.tabs.categories) as SheetProperties;
  return {
    ...side,
    requests: [
      ...side.requests,
      ...categoryFillRequests(sheet.sheetId, SEED_CATEGORIES),
    ],
    categoriesSeeded: true,
  };
}

/**
 * The D2 dropdown points at `Statuses!$A$2:$A`, which the API rejects when
 * that tab is missing (and a rejected batch loses every other request), so a
 * missing Statuses tab is added with the seed labels just before it.
 */
export function d2Requests(state: State, statusCol: number): SideResult {
  const out =
    state.tabs.statuses === undefined
      ? sideTabRequests(state, "statuses", statusesTable(SEED_LABELS))
      : none();
  out.requests.push(
    statusValidationRequest(state.main.sheetId, statusCol, true),
  );
  return out;
}
