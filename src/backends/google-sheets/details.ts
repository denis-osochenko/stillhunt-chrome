/** Changes to the My details tab as Sheets requests (my-details HLD §3); what to change is decided in ops/detail-ops.ts. */
import { detailColumns, DETAILS_TITLE } from "@/tracker/details";
import {
  cellsUnderHeader,
  planDetailOp,
  type DetailContext,
  type DetailOp,
  type RemovedRow,
} from "../ops/detail-ops";
import {
  ROW_CELL_FIELDS,
  WHOLE_ROW_FIELDS,
  type RowCell,
  type WholeRowResponse,
} from "./api-types";
import { headerStyleRequests } from "./format-requests";
import { quoteTitle, type SheetProperties } from "./mapping";
import {
  textCell,
  textColumnRequest,
  writeRowsRequest,
  writeTextRequest,
} from "./requests";
import type { DetailsState, SheetSession } from "./sheet-state";

/** Requests that make the grid at least this big: a write outside it is refused. */
function growRequests(
  tab: SheetProperties,
  rows: number,
  columns: number,
): object[] {
  const grid = tab.gridProperties;
  const add = (dimension: string, length: number): object[] =>
    length > 0
      ? [{ appendDimension: { sheetId: tab.sheetId, dimension, length } }]
      : [];
  return [
    ...add("ROWS", rows - (grid?.rowCount ?? rows)),
    ...add("COLUMNS", columns - (grid?.columnCount ?? columns)),
  ];
}

/** "A", "Z", "AA" for a 0-based column. */
function columnLetters(column: number): string {
  const last = String.fromCharCode(65 + (column % 26));
  return column < 26 ? last : columnLetters(Math.floor(column / 26) - 1) + last;
}

/** The whole row as Sheets stores it: every column, with formulas, formats and notes. */
async function readRow(
  session: SheetSession,
  tab: SheetProperties,
  removed: RemovedRow,
): Promise<RowCell[]> {
  const n = removed.row + 1;
  const last = columnLetters((tab.gridProperties?.columnCount ?? 26) - 1);
  const resp = await session.client.get<WholeRowResponse>(session.path, {
    ranges: `${quoteTitle(tab.title)}!A${n}:${last}${n}`,
    fields: WHOLE_ROW_FIELDS,
  });
  return resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
}

/** Writes the header, the names and the values, on a new tab or over a blank one (D7). */
async function create(
  session: SheetSession,
  state: DetailsState,
  table: string[][],
): Promise<void> {
  const tab = state.tab ?? {
    sheetId: Math.max(0, ...state.sheetIds) + 1,
    title: DETAILS_TITLE,
  };
  const { sheetId } = tab;
  await session.batchUpdate(
    [
      ...(state.tab
        ? growRequests(tab, Math.max(table.length, 2), 2)
        : [{ addSheet: { properties: tab } }]),
      ...headerStyleRequests(sheetId, 2),
      writeRowsRequest(sheetId, 0, 0, [["Name", "Value"]]),
      ...(table.length > 1
        ? [
            writeRowsRequest(
              sheetId,
              1,
              0,
              table.slice(1).map((r) => [r[0] ?? ""]),
            ),
            writeTextRequest(
              sheetId,
              1,
              1,
              table.slice(1).map((r) => r[1] ?? ""),
            ),
          ]
        : []),
    ],
    true,
  );
  try {
    await session.batchUpdate([textColumnRequest(sheetId, 1)]);
  } catch (e) {
    // The change is saved; only rows typed into the sheet later miss the format.
    console.warn("Could not format the My details tab", e);
  }
}

/** Puts a removed row back as `row`: an inserted row and its cells in one batch. */
function insertRequests(
  tab: SheetProperties,
  table: DetailsState["table"],
  row: number,
  removed: RemovedRow,
): object[] {
  const { sheetId } = tab;
  const at = detailColumns(table);
  const stored = (removed.cells ?? []) as RowCell[];
  const cells = cellsUnderHeader(table, removed, stored).map((c) => c ?? {});
  while (cells.length <= Math.max(at.name, at.value)) cells.push({});
  // What Sheets did not give as the cell's own content comes back as the text that was shown.
  if (cells[at.name]?.userEnteredValue === undefined)
    cells[at.name] = {
      ...cells[at.name],
      userEnteredValue: { stringValue: removed.name },
    };
  if (cells[at.value]?.userEnteredValue === undefined && removed.value !== "")
    cells[at.value] = textCell(removed.value);
  const fields = ROW_CELL_FIELDS.filter(
    (f) =>
      f === "userEnteredValue" ||
      f === "userEnteredFormat" ||
      cells.some((c) => c[f] !== undefined),
  );
  return [
    ...growRequests(tab, 0, cells.length),
    {
      insertDimension: {
        range: {
          sheetId,
          dimension: "ROWS",
          startIndex: row,
          endIndex: row + 1,
        },
        // Below the last row of the grid Sheets accepts only `true`; under the header only `false` keeps its style out.
        inheritFromBefore:
          row > 1 || row >= (tab.gridProperties?.rowCount ?? row + 1),
      },
    },
    {
      updateCells: {
        start: { sheetId, rowIndex: row, columnIndex: 0 },
        rows: [{ values: cells }],
        fields: fields.join(","),
      },
    },
  ];
}

/** One change on a fresh read of the tab: one batchUpdate, or nothing when it is refused or already made. */
export async function changeDetails(
  session: SheetSession,
  op: DetailOp,
  ctx: DetailContext,
): Promise<void> {
  const state = await session.readDetails();
  const { tab, table } = state;
  const plan = planDetailOp(table, op, ctx);
  if (plan.kind === "none") return;
  if (plan.kind === "create") {
    await ctx.starting(plan.removed);
    return create(session, state, plan.table);
  }
  if (tab === undefined) return; // a missing tab plans only "none" or "create"
  const { sheetId } = tab;
  const at = detailColumns(table);
  const send = async (requests: object[], structural: boolean) => {
    await ctx.starting(
      undefined,
      plan.kind === "cell" ? plan.copies : undefined,
    );
    await session.batchUpdate(requests, structural);
  };
  switch (plan.kind) {
    case "cell": {
      const write =
        plan.column === at.value
          ? writeTextRequest(sheetId, plan.row, plan.column, [plan.text])
          : writeRowsRequest(sheetId, plan.row, plan.column, [[plan.text]]);
      const grow = growRequests(tab, 0, plan.column + 1);
      return send([...grow, write], grow.length > 0);
    }
    case "append": {
      const width = Math.max(at.name, at.value) + 1;
      const grow = growRequests(tab, plan.row + 1, width);
      return send(
        [
          ...grow,
          writeRowsRequest(sheetId, plan.row, at.name, [[plan.name]]),
          writeTextRequest(sheetId, plan.row, at.value, [plan.value]),
        ],
        grow.length > 0,
      );
    }
    case "delete": {
      const cells = await readRow(session, tab, plan.removed);
      await ctx.starting({ ...plan.removed, cells });
      return session.batchUpdate(
        [
          // Sheets refuses to delete the last row that is not frozen.
          ...((tab.gridProperties?.rowCount ?? 0) === 2
            ? growRequests(tab, 3, 0)
            : []),
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: "ROWS",
                startIndex: plan.row,
                endIndex: plan.row + 1,
              },
            },
          },
        ],
        true,
      );
    }
    case "insert":
      return send(insertRequests(tab, table, plan.row, plan.removed), true);
  }
}
