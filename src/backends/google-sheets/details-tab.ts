/** One change to the My details tab: a fresh read, the pure op, one batchUpdate (my-details HLD §6). */
import {
  DETAILS_HEADER,
  DETAILS_TITLE,
  type DetailChange,
  type DetailResult,
} from "@/tracker/details";
import { changeDetails, type DetailsOutcome } from "../ops/detail-ops";
import {
  deleteDetailRowRequest,
  insertDetailRowRequest,
  writeDetailCellsRequest,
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
    reshape(...grid.fit(edits.length, width));
    requests.push(...headerStyleRequests(sheetId, width));
  }
  for (const e of edits) {
    if (e.type === "insertRow")
      reshape(...grid.insert(e.row), insertDetailRowRequest(sheetId, e.row));
    else if (e.type === "deleteRow")
      reshape(...grid.delete(), deleteDetailRowRequest(sheetId, e.row));
    else if (e.values.length > 0) {
      reshape(...grid.fit(e.row + 1, e.column + e.values.length));
      requests.push(
        writeDetailCellsRequest(sheetId, e.row, e.column, e.values),
      );
    }
  }
  return { requests, structural };
}

/** DetailNotFound / DetailExists / SchemaInvalid are thrown before anything is written. */
export async function changeDetailsOnce(
  session: SheetSession,
  change: DetailChange,
): Promise<DetailResult> {
  const state = await session.readDetails();
  const outcome = changeDetails(state.table, change);
  const { requests, structural } = detailRequests(state, outcome);
  await session.batchUpdate(requests, structural);
  return outcome.result;
}
