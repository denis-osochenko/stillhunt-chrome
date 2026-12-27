import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import * as ops from "../ops/table-ops";
import type { SheetProperties } from "./mapping";
import {
  categoryFillRequests,
  categoryValidationRequest,
  headerStyleRequests,
  statusValidationRequest,
} from "./format-requests";
import { writeRowsRequest } from "./requests";
import { SIDE_TITLES, text, type SideTab, type State } from "./sheet-state";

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
  const out: object[] = [];
  after.forEach((row, r) => {
    const old = before[r] ?? [];
    const width = Math.max(row.length, old.length);
    for (let c = 0; c < width; c++) {
      if (text(row[c]) !== text(old[c]))
        out.push(writeRowsRequest(sheetId, r, c, [[row[c] ?? ""]]));
    }
  });
  return out;
}

/** A free sheet id for a tab this batch adds. */
export const nextSheetId = (state: State): number =>
  Math.max(0, ...state.sheetIds) + 1;

/** Writes a side tab's new table, adding the tab first when it is missing. */
export function sideTabRequests(
  state: State,
  tab: Exclude<SideTab, "details">,
  after: Cell[][],
): SideResult {
  let sheet = state.tabs[tab];
  const res = none();
  if (sheet === undefined) {
    sheet = {
      sheetId: nextSheetId(state),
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
