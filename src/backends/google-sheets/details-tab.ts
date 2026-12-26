/** Writes to the My details tab (my-details HLD §4): a fresh read, the shared op, one batchUpdate. */
import {
  detailColumns,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { editDetails } from "../ops/details-ops";
import {
  detailsTextFormatRequest,
  headerStyleRequests,
} from "./format-requests";
import { quoteTitle, type SheetProperties, type ValueRange } from "./mapping";
import { cellData, writeRowsRequest } from "./requests";
import { text, type SheetSession, type State } from "./sheet-state";
import { sideTabRequests } from "./side-tabs";

const COLUMNS = 2;

/** Requests that make the grid hold `rows` × `columns`: users trim empty rows and columns. */
function growRequests(
  tab: SheetProperties,
  rows: number,
  columns: number,
): object[] {
  const grid = tab.gridProperties;
  const add = (dimension: "ROWS" | "COLUMNS", length: number): object[] =>
    length > 0
      ? [{ appendDimension: { sheetId: tab.sheetId, dimension, length } }]
      : [];
  return [
    ...add("ROWS", rows - (grid?.rowCount ?? rows)),
    ...add("COLUMNS", columns - (grid?.columnCount ?? columns)),
  ];
}

/** A missing or completely blank tab: the header, the rows and their formats. */
function createRequests(state: State, table: Cell[][]): object[] {
  const side = sideTabRequests(state, "details", table);
  const existing = state.tabs.details;
  const { sheetId } = (existing ?? side.tabs.details) as SheetProperties;
  return [
    ...(existing ? growRequests(existing, table.length, COLUMNS) : []),
    ...side.requests,
    // sideTabRequests styles the header only of a tab it adds.
    ...(existing ? headerStyleRequests(sheetId, COLUMNS) : []),
    detailsTextFormatRequest(sheetId),
  ];
}

function rowRange(sheetId: number, row: number): object {
  return { sheetId, dimension: "ROWS", startIndex: row, endIndex: row + 1 };
}

function insertRequests(
  tab: SheetProperties,
  row: number,
  cells: Cell[],
  formulas: Record<string, string> = {},
): object[] {
  const { sheetId } = tab;
  const past = row >= (tab.gridProperties?.rowCount ?? row + 1);
  return [
    ...growRequests(tab, past ? row + 1 : 0, cells.length),
    ...(past
      ? []
      : [
          {
            insertDimension: {
              range: rowRange(sheetId, row),
              // The formats of a data row, never the header's.
              inheritFromBefore: row > 1,
            },
          },
        ]),
    {
      updateCells: {
        start: { sheetId, rowIndex: row, columnIndex: 0 },
        rows: [
          {
            values: cells.map((c, i) =>
              formulas[i] === undefined
                ? cellData(c, false)
                : { userEnteredValue: { formulaValue: formulas[i] } },
            ),
          },
        ],
        fields: "userEnteredValue",
      },
    },
  ];
}

function deleteRequests(tab: SheetProperties, row: number): object[] {
  return [
    // Sheets refuses to delete the last row below the frozen header.
    ...((tab.gridProperties?.rowCount ?? 3) <= 2
      ? growRequests(tab, 3, 0)
      : []),
    { deleteDimension: { range: rowRange(tab.sheetId, row) } },
  ];
}

/** The formulas in the user's own cells of the row, so Undo puts back the formula and not its result. */
async function rowFormulas(
  session: SheetSession,
  tab: SheetProperties,
  removed: RemovedDetail,
  header: Cell[] | undefined,
): Promise<Record<string, string>> {
  const { name, value } = detailColumns(header);
  const own = removed.cells.flatMap((c, i) =>
    i !== name && i !== value && text(c) !== "" ? [i] : [],
  );
  if (own.length === 0) return {};
  const resp = await session.client.get<ValueRange>(
    `${session.path}/values/${encodeURIComponent(quoteTitle(tab.title))}`,
    { valueRenderOption: "FORMULA" },
  );
  const row = resp.values?.[removed.index] ?? [];
  return Object.fromEntries(
    own.flatMap((i) => {
      const f = row[i];
      // Text that only looks like a formula reads the same both ways.
      return typeof f === "string" &&
        f.startsWith("=") &&
        f !== removed.cells[i]
        ? [[String(i), f]]
        : [];
    }),
  );
}

export async function editDetailsTab(
  session: SheetSession,
  change: DetailChange,
): Promise<RemovedDetail | null> {
  const state = await session.read(true); // fresh grid size
  const tab = state.tabs.details;
  const { table, step, removed } = editDetails(
    state.doc.tables.details,
    change,
  );
  if (step.kind === "none") return null;
  if (tab === undefined || step.kind === "create") {
    await session.batchUpdate(createRequests(state, table), true);
    return removed ?? null;
  }
  let result = removed ?? null;
  let requests: object[];
  switch (step.kind) {
    case "cells":
      requests = [
        ...growRequests(
          tab,
          step.row + 1,
          Math.max(...step.cells.map((c) => c.column)) + 1,
        ),
        ...step.cells.map((c) =>
          writeRowsRequest(tab.sheetId, step.row, c.column, [[c.value]]),
        ),
      ];
      break;
    case "insertRow":
      requests = insertRequests(
        tab,
        step.row,
        step.cells,
        change.kind === "restore" ? change.removed.formulas : undefined,
      );
      break;
    case "deleteRow": {
      requests = deleteRequests(tab, step.row);
      if (result !== null) {
        const formulas = await rowFormulas(session, tab, result, table[0]);
        if (Object.keys(formulas).length > 0) result = { ...result, formulas };
      }
      break;
    }
  }
  // The cached tab list still holds; the grid size it carries is never used from the cache.
  await session.batchUpdate(requests);
  return result;
}
