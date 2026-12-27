/**
 * One change to the `My details` tab (my-details HLD §5.2): a fresh read, the pure op, and one
 * batchUpdate that touches one row. Values are written as strings in text-formatted cells, so
 * nothing is parsed by Sheets.
 */
import {
  DETAILS_HEADER,
  DETAILS_TITLE,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { applyDetailChange, type DetailEdit } from "../ops/details-ops";
import { ROW_CELL_FIELDS, type RowCellsResponse } from "./api-types";
import { headerStyleRequests } from "./format-requests";
import { quoteTitle, type SheetProperties } from "./mapping";
import { detailCellData, textFormatRequest } from "./requests";
import type { SheetSession, State } from "./sheet-state";

/** Everything a cell holds that Undo writes back. */
const ROW_WRITE_FIELDS =
  "userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation";
const TEXT_FIELDS = "userEnteredValue,userEnteredFormat.numberFormat";

interface Plan {
  requests: object[];
  /** A tab or grid cells were added: the cached tab list is stale. */
  structural: boolean;
}

/** appendDimension for the rows and columns the tab lacks. */
function grow(tab: SheetProperties, rows: number, columns: number): object[] {
  const grid = tab.gridProperties;
  return (
    [
      ["ROWS", rows - (grid?.rowCount ?? rows)],
      ["COLUMNS", columns - (grid?.columnCount ?? columns)],
    ] as const
  )
    .filter(([, length]) => length > 0)
    .map(([dimension, length]) => ({
      appendDimension: { sheetId: tab.sheetId, dimension, length },
    }));
}

const updateCells = (
  sheetId: number,
  rowIndex: number,
  columnIndex: number,
  rows: object[][],
  fields: string,
): object => ({
  updateCells: {
    start: { sheetId, rowIndex, columnIndex },
    rows: rows.map((values) => ({ values })),
    fields,
  },
});

/** The whole predefined table with the change, on a missing or blank tab. */
function createPlan(state: State, table: Cell[][]): Plan {
  const found = state.details.tab;
  const tab = found ?? {
    sheetId: Math.max(0, ...state.sheetIds) + 1,
    title: DETAILS_TITLE,
  };
  const width = DETAILS_HEADER.length;
  return {
    requests: [
      ...(found ? [] : [{ addSheet: { properties: tab } }]),
      ...grow(tab, table.length, width),
      ...headerStyleRequests(tab.sheetId, width),
      textFormatRequest(tab.sheetId),
      updateCells(
        tab.sheetId,
        0,
        0,
        table.map((row) =>
          Array.from({ length: width }, (_, c) =>
            detailCellData(String(row[c] ?? "")),
          ),
        ),
        TEXT_FIELDS,
      ),
    ],
    structural: true,
  };
}

function editPlan(tab: SheetProperties, edit: DetailEdit): Plan {
  const { sheetId } = tab;
  if (edit.kind === "none") return { requests: [], structural: false };
  if (edit.kind === "cell") {
    const added = grow(tab, edit.row + 1, edit.column + 1);
    return {
      requests: [
        ...added,
        // A cleared cell keeps its format.
        updateCells(
          sheetId,
          edit.row,
          edit.column,
          [[detailCellData(edit.text)]],
          edit.text === "" ? "userEnteredValue" : TEXT_FIELDS,
        ),
      ],
      structural: added.length > 0,
    };
  }
  if (edit.kind === "append") {
    const added = grow(
      tab,
      edit.row + 1,
      Math.max(...edit.cells.map((c) => c.column)) + 1,
    );
    return {
      requests: [
        ...added,
        ...edit.cells.map((c) =>
          updateCells(
            sheetId,
            edit.row,
            c.column,
            [[detailCellData(c.text)]],
            TEXT_FIELDS,
          ),
        ),
      ],
      structural: added.length > 0,
    };
  }
  const range = {
    sheetId,
    dimension: "ROWS",
    startIndex: edit.row,
    endIndex: edit.row + 1,
  };
  if (edit.kind === "delete") {
    // Google refuses to delete the last row that is not frozen.
    const added = grow(tab, 3, 0);
    return {
      requests: [...added, { deleteDimension: { range } }],
      structural: added.length > 0,
    };
  }
  // Right under the header a row inherits from the row below, so it never takes the header's style.
  const inheritFromBefore = edit.row > 1;
  const added = grow(
    tab,
    inheritFromBefore ? edit.row : edit.row + 1,
    edit.cells.length,
  );
  return {
    requests: [
      ...added,
      { insertDimension: { range, inheritFromBefore } },
      updateCells(
        sheetId,
        edit.row,
        0,
        [edit.cells as object[]],
        ROW_WRITE_FIELDS,
      ),
    ],
    structural: added.length > 0,
  };
}

/** The row about to be deleted, every column, for Undo. */
async function readRow(
  session: SheetSession,
  tab: SheetProperties,
  row: number,
): Promise<unknown[]> {
  const resp = await session.client.get<RowCellsResponse>(session.path, {
    ranges: `${quoteTitle(tab.title)}!${row + 1}:${row + 1}`,
    fields: ROW_CELL_FIELDS,
  });
  return resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
}

/** Returns the removed row for a `remove`, else null. */
export async function changeDetails(
  session: SheetSession,
  change: DetailChange,
): Promise<RemovedDetail | null> {
  // Fresh metadata: the grid's size matters. "strict": never address a row by a name it could not read.
  const state = await session.read(true, { details: "strict" });
  const { table, created, edit } = applyDetailChange(
    state.details.table,
    change,
  );
  if (edit.kind === "none") return null;
  const { tab } = state.details;
  let removed: RemovedDetail | null = null;
  if (edit.kind === "delete") {
    const cells =
      created || tab === undefined
        ? [edit.removed.name, edit.removed.value].map(detailCellData)
        : await readRow(session, tab, edit.row);
    removed = { ...edit.removed, cells };
  }
  const plan =
    created || tab === undefined
      ? createPlan(state, table)
      : editPlan(tab, edit);
  await session.batchUpdate(plan.requests, plan.structural);
  return removed;
}
