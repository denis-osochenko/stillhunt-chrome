/** Writes to the My details tab (my-details LLD §4.2): one change, one batchUpdate. */
import {
  DETAILS_TITLE,
  REMOVED_DATA_MAX,
  type DetailChange,
  type DetailResult,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { changeDetail, type DetailsEdit } from "../ops/details-ops";
import { ROW_CELL_FIELDS, ROW_FIELDS, type RowResponse } from "./api-types";
import { headerStyleRequests } from "./format-requests";
import { quoteTitle, type SheetProperties } from "./mapping";
import {
  textColumnsRequest,
  updateRowCellsRequests,
  writeRowsRequest,
} from "./requests";
import type { DetailOptions } from "../types";
import type { SheetSession, State } from "./sheet-state";

interface EditRequests {
  requests: object[];
  /** The tab list or a grid size changed: the cached metadata is out of date. */
  structural: boolean;
}

const rowsRange = (sheetId: number, row: number): object => ({
  sheetId,
  dimension: "ROWS",
  startIndex: row,
  endIndex: row + 1,
});

const addRows = (sheetId: number, length: number): object => ({
  appendDimension: { sheetId, dimension: "ROWS", length },
});

/** Requests that make room for `rows` × `columns`; none while the grid is large enough. */
function growRequests(
  { sheetId, gridProperties }: SheetProperties,
  rows: number,
  columns: number,
): object[] {
  const missingRows = rows - (gridProperties?.rowCount ?? rows);
  const missingColumns = columns - (gridProperties?.columnCount ?? columns);
  return [
    ...(missingRows > 0 ? [addRows(sheetId, missingRows)] : []),
    ...(missingColumns > 0
      ? [
          {
            appendDimension: {
              sheetId,
              dimension: "COLUMNS",
              length: missingColumns,
            },
          },
        ]
      : []),
  ];
}

/** One updateCells per filled cell, so the user's own columns are not written. */
const filledCells = (sheetId: number, row: number, cells: Cell[]): object[] =>
  updateRowCellsRequests(
    sheetId,
    row,
    cells
      .map((value, col) => ({ col, value }))
      .filter(({ value }) => value !== ""),
  );

function seedRequests(state: State, table: Cell[][]): EditRequests {
  const width = table[0]?.length ?? 0;
  const tab = state.details ?? {
    sheetId: Math.max(0, ...state.sheetIds) + 1,
    title: DETAILS_TITLE,
  };
  return {
    requests: [
      ...(state.details ? [] : [{ addSheet: { properties: tab } }]),
      ...growRequests(tab, table.length, width),
      ...headerStyleRequests(tab.sheetId, width),
      textColumnsRequest(tab.sheetId, width),
      writeRowsRequest(tab.sheetId, 0, 0, table),
    ],
    structural: true,
  };
}

/**
 * The new row, then its cells: everything the row held when the removal handed it over, else the name and the value.
 * The row is always inserted, never only written: `rowCount` can be older than the sheet, and a row that was added by hand meanwhile must move down, not be replaced.
 */
function insertRequests(
  tab: SheetProperties,
  edit: Extract<DetailsEdit, { kind: "insert" }>,
): EditRequests {
  const { sheetId, gridProperties } = tab;
  const { row, cells, data } = edit;
  const held = data === undefined ? null : (JSON.parse(data) as object[]);
  const width = held?.length ?? cells.length;
  const full = row >= (gridProperties?.rowCount ?? Infinity);
  return {
    requests: [
      // Every row above exists, so one more makes the place a valid one.
      ...(full ? [addRows(sheetId, 1)] : []),
      ...growRequests(tab, 0, width),
      {
        insertDimension: {
          range: rowsRange(sheetId, row),
          // Directly below the header the row takes the look of the row after it.
          inheritFromBefore: row > 1,
        },
      },
      ...(held
        ? [
            {
              updateCells: {
                start: { sheetId, rowIndex: row, columnIndex: 0 },
                rows: [{ values: held }],
                fields: ROW_CELL_FIELDS,
              },
            },
          ]
        : filledCells(sheetId, row, cells)),
    ],
    structural: true,
  };
}

/** The requests of one edit; every edit but `seed` needs the tab. */
export function detailsEditRequests(
  state: State,
  edit: DetailsEdit,
): EditRequests {
  if (edit.kind === "seed") return seedRequests(state, edit.table);
  const tab = state.details;
  if (edit.kind === "none" || tab === undefined)
    return { requests: [], structural: false };
  const { sheetId, gridProperties } = tab;
  switch (edit.kind) {
    case "cell": {
      const grow = growRequests(tab, 0, edit.column + 1);
      return {
        requests: [
          ...grow,
          ...updateRowCellsRequests(sheetId, edit.row, [
            { col: edit.column, value: edit.text },
          ]),
        ],
        structural: grow.length > 0,
      };
    }
    case "append": {
      const grow = growRequests(tab, edit.row + 1, edit.cells.length);
      return {
        requests: [...grow, ...filledCells(sheetId, edit.row, edit.cells)],
        structural: grow.length > 0,
      };
    }
    case "delete": {
      // Google refuses to delete the only row that is not frozen.
      const loose =
        (gridProperties?.rowCount ?? Infinity) -
        (gridProperties?.frozenRowCount ?? 0);
      return {
        requests: [
          ...(loose <= 1 ? [addRows(sheetId, 1)] : []),
          { deleteDimension: { range: rowsRange(sheetId, edit.row) } },
        ],
        structural: true,
      };
    }
    case "insert":
      return insertRequests(tab, edit);
  }
}

/** Everything one row holds, as JSON; undefined when it is empty or too large to hand over. */
async function rowData(
  session: SheetSession,
  tab: SheetProperties,
  row: number,
): Promise<string | undefined> {
  const resp = await session.client.get<RowResponse>(session.path, {
    ranges: `${quoteTitle(tab.title)}!${row + 1}:${row + 1}`,
    fields: ROW_FIELDS,
  });
  const values = resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values;
  const data = values && JSON.stringify(values);
  return data && data.length <= REMOVED_DATA_MAX ? data : undefined;
}

/** Finds the row on a fresh read and makes the one edit (my-details HLD §4). */
export async function changeDetails(
  session: SheetSession,
  change: DetailChange,
  { tried, sending }: DetailOptions = {},
): Promise<DetailResult> {
  const state = await session.read(false, { details: true });
  const { edit, details, attempt } = changeDetail(
    state.doc.tables.details,
    change,
    tried,
  );
  const removed = attempt?.removed;
  if (removed && edit.kind === "delete" && state.details) {
    const data = await rowData(session, state.details, edit.row);
    if (data !== undefined) removed.data = data;
  }
  const { requests, structural } = detailsEditRequests(state, edit);
  if (attempt) await sending?.(attempt);
  await session.batchUpdate(requests, structural);
  return { details };
}
