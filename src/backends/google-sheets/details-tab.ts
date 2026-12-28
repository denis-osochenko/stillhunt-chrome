/** One change to the My details tab: a fresh read, the pure op, one batchUpdate (my-details HLD §6). */
import {
  DETAILS_HEADER,
  DETAILS_TITLE,
  type DetailChange,
  type DetailResult,
  type RemovedDetail,
} from "@/tracker/details";
import { changeDetails, type DetailsOutcome } from "../ops/detail-ops";
import {
  deleteDetailRowRequest,
  insertDetailRowRequest,
  writeDetailCellsRequest,
  writeOwnCellsRequest,
} from "./detail-requests";
import { headerStyleRequests } from "./format-requests";
import type { SheetProperties } from "./mapping";
import type { DetailsState, SheetSession } from "./sheet-state";

/** The grid Google gives a tab added without a size. */
const NEW_GRID = { rowCount: 1000, columnCount: 26 };

/** Requests that keep the tab's grid large enough; an unknown size is left to the API. */
class Grid {
  private rows: number;
  private columns: number;
  private readonly frozen: number;

  constructor(
    private readonly sheetId: number,
    grid: SheetProperties["gridProperties"] = {},
  ) {
    this.rows = grid.rowCount ?? Infinity;
    this.columns = grid.columnCount ?? Infinity;
    this.frozen = grid.frozenRowCount ?? 0;
  }

  private append(dimension: "ROWS" | "COLUMNS", length: number): object {
    return { appendDimension: { sheetId: this.sheetId, dimension, length } };
  }

  /** Room for `rows` rows and `columns` columns. */
  fit(rows: number, columns = 0): object[] {
    const out: object[] = [];
    if (rows > this.rows) {
      out.push(this.append("ROWS", rows - this.rows));
      this.rows = rows;
    }
    if (columns > this.columns) {
      out.push(this.append("COLUMNS", columns - this.columns));
      this.columns = columns;
    }
    return out;
  }

  /** Before a blank row at `row`, which Google accepts only at an index the grid has. */
  insert(row: number): object[] {
    const out = this.fit(row + 1);
    this.rows += 1;
    return out;
  }

  /** Before a row is deleted: Google refuses to leave only frozen rows. */
  delete(): object[] {
    const out = this.fit(this.frozen + 2);
    this.rows -= 1;
    return out;
  }
}

/** The batch that writes `outcome`; `structural` = it adds the tab or changes its grid. */
export function detailRequests(
  state: Pick<DetailsState, "tab" | "sheetIds">,
  outcome: DetailsOutcome,
): { requests: object[]; structural: boolean } {
  const { edits, seeded } = outcome;
  if (edits.length === 0) return { requests: [], structural: false };
  const { tab } = state;
  const sheetId = tab?.sheetId ?? Math.max(0, ...state.sheetIds) + 1;
  const grid = new Grid(sheetId, tab ? tab.gridProperties : NEW_GRID);
  const width = DETAILS_HEADER.length;
  const requests: object[] = [];
  let structural = tab === undefined;
  /** Requests that change the tab's grid. */
  const reshape = (...added: object[]): void => {
    requests.push(...added);
    structural ||= added.length > 0;
  };

  if (tab === undefined)
    requests.push({
      addSheet: { properties: { sheetId, title: DETAILS_TITLE } },
    });
  if (tab === undefined || seeded) {
    // Google refuses to style cells outside the grid and to freeze its only row.
    reshape(...grid.fit(Math.max(...edits.map((e) => e.row)) + 1, width));
    requests.push(...headerStyleRequests(sheetId, width));
  }
  for (const e of edits) {
    if (e.type === "insertRow")
      reshape(...grid.insert(e.row), insertDetailRowRequest(sheetId, e.row));
    else if (e.type === "deleteRow")
      reshape(...grid.delete(), deleteDetailRowRequest(sheetId, e.row));
    else if (e.type === "writeCells") {
      reshape(...grid.fit(e.row + 1, e.column + e.cells.length));
      requests.push(writeOwnCellsRequest(sheetId, e.row, e.column, e.cells));
    } else if (e.values.length > 0) {
      reshape(...grid.fit(e.row + 1, e.column + e.values.length));
      requests.push(
        writeDetailCellsRequest(sheetId, e.row, e.column, e.values),
      );
    }
  }
  return { requests, structural };
}

/**
 * `removed` with the user's own cells as Google stores them, so that Undo gives back formulas, numbers and formats.
 * Read before the row is deleted: when that fails, so does the change.
 */
async function withOwnCells(
  session: SheetSession,
  tab: SheetProperties,
  removed: RemovedDetail,
): Promise<RemovedDetail> {
  const { extra = [], ...rest } = removed;
  const cells = (await session.readRowCells(tab, removed.row)).slice(
    DETAILS_HEADER.length,
  );
  while (cells.length > 0 && Object.keys(cells.at(-1) ?? {}).length === 0)
    cells.pop();
  if (cells.length === 0) return rest;
  return {
    ...rest,
    extra: cells.map((source, i) => ({
      value: extra[i]?.value ?? "",
      source,
    })),
  };
}

/** DetailNotFound / DetailExists / SchemaInvalid are thrown before anything is written. */
export async function changeDetailsOnce(
  session: SheetSession,
  change: DetailChange,
): Promise<DetailResult> {
  const state = await session.readDetails();
  const outcome = changeDetails(state.table, change);
  const { requests, structural } = detailRequests(state, outcome);
  const { removed } = outcome.result;
  // The rows of a missing or blank tab are ours: there are no cells of the user to keep.
  const result =
    removed && state.tab && !outcome.seeded
      ? { removed: await withOwnCells(session, state.tab, removed) }
      : outcome.result;
  await session.batchUpdate(requests, structural);
  return result;
}
