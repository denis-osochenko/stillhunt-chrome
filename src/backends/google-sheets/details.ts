/** The My details tab in Google Sheets: one change, one batchUpdate (my-details HLD §4). */
import {
  detailColumns,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import type { ChangeLog } from "../types";
import {
  planDetailChange,
  removedBy,
  type DetailColumns,
  type DetailPlan,
} from "../ops/details-ops";
import { ROW_DATA_FIELDS, type RowDataResponse } from "./api-types";
import { headerStyleRequests } from "./format-requests";
import { quoteTitle, type SheetProperties } from "./mapping";
import {
  styledCellRequest,
  textCellRequest,
  writeRowsRequest,
} from "./requests";
import { SIDE_TITLES, type SheetSession, type State } from "./sheet-state";

interface Write {
  requests: object[];
  /** The tab list or the grid size changes: the cached metadata goes stale. */
  structural: boolean;
}

const blank = (c: Cell | undefined): boolean => String(c ?? "").trim() === "";

/** appendDimension requests so that the grid holds `rows` rows and `columns` columns. */
function growRequests(
  sheet: SheetProperties,
  rows: number,
  columns: number,
): object[] {
  const out: object[] = [];
  const grid = sheet.gridProperties;
  const sizes = [
    ["ROWS", grid?.rowCount, rows],
    ["COLUMNS", grid?.columnCount, columns],
  ] as const;
  for (const [dimension, have, need] of sizes) {
    if (have !== undefined && have < need)
      out.push({
        appendDimension: {
          sheetId: sheet.sheetId,
          dimension,
          length: need - have,
        },
      });
  }
  return out;
}

/** The whole new table, adding the tab first when it is missing. */
function seedWrite(state: State, table: Cell[][]): Write {
  const requests: object[] = [];
  let sheet = state.tabs.details;
  const added = sheet === undefined;
  if (sheet === undefined) {
    sheet = {
      sheetId: Math.max(0, ...state.sheetIds) + 1,
      title: SIDE_TITLES.details,
    };
    requests.push({ addSheet: { properties: sheet } });
  }
  const width = Math.max(...table.map((r) => r.length));
  const grow = growRequests(sheet, table.length, width);
  const { sheetId } = sheet;
  const header = table[0] ?? [];
  const { name, value } = detailColumns(table);
  requests.push(
    ...grow,
    ...headerStyleRequests(sheetId, header.length),
    writeRowsRequest(sheetId, 0, 0, [header]),
  );
  table.forEach((row, r) => {
    if (r === 0) return;
    row.forEach((cell, c) => {
      if (c === name || c === value)
        requests.push(textCellRequest(sheetId, r, c, String(cell ?? "")));
      else if (!blank(cell))
        requests.push(writeRowsRequest(sheetId, r, c, [[cell]]));
    });
  });
  return { requests, structural: added || grow.length > 0 };
}

/** The cells of a new row: as they were stored when known, else Name and Value as text and the others as plain values. */
function rowRequests(
  sheetId: number,
  row: number,
  cells: Cell[],
  columns: DetailColumns,
  styled: (object | null)[] = [],
): object[] {
  const out: object[] = [];
  const width = Math.max(cells.length, styled.length);
  for (let c = 0; c < width; c++) {
    const data = styled[c];
    if (data) out.push(styledCellRequest(sheetId, row, c, data));
    else if (c === columns.name || c === columns.value)
      out.push(textCellRequest(sheetId, row, c, String(cells[c] ?? "")));
    else if (!blank(cells[c]))
      out.push(writeRowsRequest(sheetId, row, c, [[cells[c] as Cell]]));
  }
  return out;
}

function insertWrite(
  sheet: SheetProperties,
  table: Cell[][],
  plan: Extract<DetailPlan, { kind: "insert" }>,
): Write {
  const { sheetId } = sheet;
  const { row, cells, columns, styled } = plan;
  // Below the last row the grid usually has a free one; elsewhere a row is inserted.
  const append = row >= table.length;
  const grow = growRequests(
    sheet,
    append ? row + 1 : 0,
    Math.max(cells.length, styled?.length ?? 0),
  );
  const insert = append
    ? []
    : [
        {
          insertDimension: {
            range: {
              sheetId,
              dimension: "ROWS",
              startIndex: row,
              endIndex: row + 1,
            },
            inheritFromBefore: row > 1,
          },
        },
      ];
  return {
    requests: [
      ...grow,
      ...insert,
      ...rowRequests(sheetId, row, cells, columns, styled),
    ],
    structural: !append || grow.length > 0,
  };
}

function deleteWrite(sheet: SheetProperties, row: number): Write {
  // Sheets refuses to delete the last row below a frozen header.
  const rows = sheet.gridProperties?.rowCount;
  const grow =
    rows !== undefined && rows <= 2 ? growRequests(sheet, rows + 1, 0) : [];
  return {
    requests: [
      ...grow,
      {
        deleteDimension: {
          range: {
            sheetId: sheet.sheetId,
            dimension: "ROWS",
            startIndex: row,
            endIndex: row + 1,
          },
        },
      },
    ],
    structural: true,
  };
}

function writeOf(state: State, plan: DetailPlan): Write {
  if (plan.kind === "none") return { requests: [], structural: false };
  if (plan.kind === "seed") return seedWrite(state, plan.table);
  // Every other plan comes from a table with content, so the tab exists.
  const sheet = state.tabs.details as SheetProperties;
  const table = state.doc.tables.details ?? [];
  if (plan.kind === "insert") return insertWrite(sheet, table, plan);
  if (plan.kind === "delete") return deleteWrite(sheet, plan.row);
  const grow = growRequests(sheet, 0, plan.column + 1);
  return {
    requests: [
      ...grow,
      textCellRequest(sheet.sheetId, plan.row, plan.column, plan.value),
    ],
    structural: grow.length > 0,
  };
}

/**
 * The stored form of a removed row, so Undo puts formulas, formats, notes and dropdowns back;
 * undefined when the read fails, and the plain values stand in.
 */
async function readStyled(
  session: SheetSession,
  sheet: SheetProperties,
  row: number,
): Promise<(object | null)[] | undefined> {
  try {
    const resp = await session.client.get<RowDataResponse>(session.path, {
      ranges: `${quoteTitle(sheet.title)}!${row + 1}:${row + 1}`,
      fields: ROW_DATA_FIELDS,
    });
    const values = resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
    return values.map((v) => (Object.keys(v).length === 0 ? null : v));
  } catch (e) {
    console.warn("Could not read the removed row's cells", e);
    return undefined;
  }
}

export async function changeDetails(
  session: SheetSession,
  change: DetailChange,
  log: ChangeLog | undefined,
): Promise<RemovedDetail | null> {
  const state = await session.read(false, { shownDetails: true });
  const table = state.doc.tables.details ?? [];
  const plan = planDetailChange(table, change, log?.sent); // RowNotFound / Duplicate / SchemaInvalid
  let removed = removedBy(plan);
  if (plan.kind === "delete") {
    const styled = await readStyled(
      session,
      state.tabs.details as SheetProperties,
      plan.row,
    );
    if (styled) removed = { ...plan.removed, styled };
  }
  if (plan.kind === "none") return removed;
  const { requests, structural } = writeOf(state, plan);
  await log?.sending({ removed });
  await session.batchUpdate(requests, structural);
  return removed;
}
