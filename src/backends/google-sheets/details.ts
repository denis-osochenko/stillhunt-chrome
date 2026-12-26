/** The Sheets writes of My details: each change reads the tab afresh and sends one batchUpdate. */
import {
  DETAILS_TITLE,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { markMaybeWritten } from "@/errors";
import type { Cell } from "@/tracker/parse";
import {
  applyDetailEdit,
  detailsBase,
  planDetail,
  removalOf,
} from "../ops/details-ops";
import type { DetailEdit } from "../ops/details-ops";
import type { RowDataResponse } from "./api-types";
import { ROW_DATA_FIELDS } from "./api-types";
import {
  findSheet,
  pickMainSheet,
  quoteTitle,
  type SheetProperties,
  type ValueRange,
} from "./mapping";
import {
  deleteRowRequests,
  insertDetailRequests,
  textCellRequest,
} from "./requests";
import { sideTabRequests } from "./side-tabs";
import type { SheetSession, State } from "./sheet-state";

export async function changeDetail(
  session: SheetSession,
  change: DetailChange,
): Promise<RemovedDetail | null> {
  // Fresh metadata: the row requests depend on the grid as it is now.
  const sheets = (await session.metadata(true)).sheets ?? [];
  const main = pickMainSheet(sheets)?.properties;
  const found = findSheet(sheets, DETAILS_TITLE)?.properties;
  const tab = found && found.sheetId !== main?.sheetId ? found : undefined;
  const rows = tab ? await readRows(session, tab) : undefined;
  const { table, created } = detailsBase(rows);
  const edit = planDetail(table, change);
  if (created || !tab) {
    await createTab(session, sheets, tab, applyDetailEdit(table, edit));
    return edit.type === "delete" ? removedRow(table, edit, []) : null;
  }
  switch (edit.type) {
    case "none":
      return null;
    case "cell":
      await write(session, [
        ...widen(tab, edit.col + 1),
        textCellRequest(tab.sheetId, edit.row, edit.col, edit.text),
      ]);
      return null;
    case "insert": {
      const cells = change.kind === "restore" ? change.cells : undefined;
      await write(
        session,
        [
          ...widen(tab, Math.max(edit.cells.length, cells?.length ?? 0)),
          ...insertDetailRequests(
            tab.sheetId,
            edit.row,
            tab.gridProperties?.rowCount ?? 0,
            edit.cells,
            cells,
          ),
        ],
        true, // the grid grew
      );
      return null;
    }
    case "delete": {
      const removed = removedRow(
        table,
        edit,
        await readCells(session, tab, edit.row),
      );
      await write(
        session,
        deleteRowRequests(
          tab.sheetId,
          edit.row,
          tab.gridProperties?.rowCount ?? 0,
        ),
        true,
      );
      return removed;
    }
  }
}

async function write(
  session: SheetSession,
  requests: object[],
  grew?: boolean,
): Promise<void> {
  try {
    await session.batchUpdate(requests, grew);
  } catch (e) {
    throw markMaybeWritten(e);
  }
}

async function readRows(
  session: SheetSession,
  tab: SheetProperties,
): Promise<Cell[][]> {
  const resp = await session.client.get<ValueRange>(
    `${session.path}/values/${encodeURIComponent(quoteTitle(tab.title))}`,
    { valueRenderOption: "FORMATTED_VALUE" },
  );
  return resp.values ?? [];
}

/** The row's cells as the user entered them: values, formulas, formats and notes. */
async function readCells(
  session: SheetSession,
  tab: SheetProperties,
  row: number,
): Promise<object[]> {
  const resp = await session.client.get<RowDataResponse>(session.path, {
    ranges: `${quoteTitle(tab.title)}!${row + 1}:${row + 1}`,
    // With the computed value, so a spilled formula result is told from a typed one.
    fields: ROW_DATA_FIELDS.replace(
      "userEnteredValue",
      "userEnteredValue,effectiveValue",
    ),
  });
  return resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
}

/** A column the API did not describe keeps its text; a computed cell gets none back. */
function removedRow(
  table: Cell[][],
  edit: Extract<DetailEdit, { type: "delete" }>,
  entered: object[],
): RemovedDetail {
  const shown = table[edit.row] ?? [];
  const width = Math.max(shown.length, entered.length);
  return {
    ...removalOf(table, edit.row),
    cells: Array.from({ length: width }, (_, i) => {
      const value = String(shown[i] ?? "");
      if (entered[i] === undefined)
        return value === "" ? {} : { userEnteredValue: { stringValue: value } };
      const cell = { ...(entered[i] as { effectiveValue?: object }) };
      delete cell.effectiveValue;
      return cell;
    }),
  };
}

const widen = (tab: SheetProperties, width: number): object[] =>
  grow(tab, "COLUMNS", tab.gridProperties?.columnCount, width);

const deepen = (tab: SheetProperties, rows: number): object[] =>
  grow(tab, "ROWS", tab.gridProperties?.rowCount, rows);

/** A tab whose grid was trimmed by hand grows before it is written past them. */
function grow(
  tab: SheetProperties,
  dimension: "COLUMNS" | "ROWS",
  have: number | undefined,
  need: number,
): object[] {
  return have !== undefined && need > have
    ? [
        {
          appendDimension: {
            sheetId: tab.sheetId,
            dimension,
            length: need - have,
          },
        },
      ]
    : [];
}

/** The first change of a tracker without the tab (or with a blank one): the whole tab in one batch. */
async function createTab(
  session: SheetSession,
  sheets: Array<{ properties: SheetProperties }>,
  blank: SheetProperties | undefined,
  table: Cell[][],
): Promise<void> {
  const main = pickMainSheet(sheets)?.properties as SheetProperties;
  const state: State = {
    main,
    tabs: blank ? { details: blank } : {},
    sheetIds: new Set(sheets.map((s) => s.properties.sheetId)),
    doc: {
      tables: { main: [], statuses: [], settings: [], categories: [] },
      rules: [],
    },
  };
  const side = sideTabRequests(state, "details", table);
  const sheetId = (blank ?? side.tabs.details)?.sheetId as number;
  await write(
    session,
    [
      ...(blank ? [...widen(blank, 2), ...deepen(blank, table.length)] : []),
      ...side.requests,
      ...table
        .slice(1)
        .map((row, i) =>
          textCellRequest(sheetId, i + 1, 1, String(row[1] ?? "")),
        ),
    ],
    side.added,
  );
}
