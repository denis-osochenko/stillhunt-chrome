/**
 * The My details tab in Google Sheets (my-details HLD §3, §4). A change reads the
 * tab afresh right before its one batchUpdate; what it writes is planned in
 * ops/detail-ops.ts. Name and Value cells are strings with the text format, so
 * Sheets never turns a value into a number, a date or a formula.
 */
import { TrackerError } from "@/errors";
import {
  DETAILS_HEADER,
  DETAILS_TITLE,
  readDetailTab,
  sameDetail,
  type DetailOp,
  type RemovedDetail,
} from "@/tracker/details";
import { columnLetter } from "@/tracker/formulas";
import type { Cell } from "@/tracker/parse";
import {
  applyDetailEdit,
  planDetailOp,
  type DetailEdit,
} from "../ops/detail-ops";
import type { RemovedLog } from "../types";
import { headerStyleRequests } from "./format-requests";
import { quoteTitle, type SheetProperties } from "./mapping";
import { textCellRequest, writeRowsRequest } from "./requests";
import type { SheetSession } from "./sheet-state";

/** What a deleted row is restored from. */
const ROW_FIELDS =
  "sheets(data(rowData(values(formattedValue,userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation))))";
/** Cell properties a restored row always sets, and those it sets when the row had them. */
const ALWAYS_FIELDS = ["userEnteredValue", "userEnteredFormat"] as const;
const OPTIONAL_FIELDS = ["note", "textFormatRuns", "dataValidation"] as const;
/** The row moved between two reads this many times: give up instead of guessing. */
const MAX_TRIES = 3;

interface CellCopy {
  formattedValue?: string;
  [field: string]: unknown;
}

interface RowResponse {
  sheets?: Array<{
    data?: Array<{ rowData?: Array<{ values?: CellCopy[] }> }>;
  }>;
}

/** The text format on the Name and Value columns below the header: what the user types in the sheet stays text too. */
export function detailColumnsRequest(sheetId: number): object {
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: 1,
        startColumnIndex: 0,
        endColumnIndex: DETAILS_HEADER.length,
      },
      cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } },
      fields: "userEnteredFormat.numberFormat",
    },
  };
}

/** Requests that make the grid at least `rows` by `columns`. */
function growRequests(
  { sheetId, gridProperties }: SheetProperties,
  rows: number,
  columns: number,
): object[] {
  const append = (dimension: "ROWS" | "COLUMNS", need: number, have = need) =>
    need > have
      ? [{ appendDimension: { sheetId, dimension, length: need - have } }]
      : [];
  return [
    ...append("ROWS", rows, gridProperties?.rowCount),
    ...append("COLUMNS", columns, gridProperties?.columnCount),
  ];
}

/** The whole tab: added when missing, else a blank one that is filled in. */
function seedRequests(
  sheet: SheetProperties | undefined,
  newSheetId: number,
  table: Cell[][],
): object[] {
  const width = DETAILS_HEADER.length;
  const sheetId = sheet?.sheetId ?? newSheetId;
  return [
    ...(sheet
      ? growRequests(sheet, table.length, width)
      : [{ addSheet: { properties: { sheetId, title: DETAILS_TITLE } } }]),
    ...headerStyleRequests(sheetId, width),
    detailColumnsRequest(sheetId),
    writeRowsRequest(sheetId, 0, 0, table),
  ];
}

function deleteRequests(sheet: SheetProperties, row: number): object[] {
  const { rowCount, frozenRowCount = 0 } = sheet.gridProperties ?? {};
  // Sheets refuses to delete the last row that is not frozen.
  const last = rowCount !== undefined && rowCount - 1 <= frozenRowCount;
  return [
    ...(last ? growRequests(sheet, rowCount + 1, 0) : []),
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
  ];
}

function insertRequests(
  sheet: SheetProperties,
  row: number,
  removed: RemovedDetail,
): object[] {
  const { sheetId, gridProperties } = sheet;
  const cells = (removed.data ??
    removed.cells.map((c) =>
      c === "" ? {} : { userEnteredValue: { stringValue: c } },
    )) as CellCopy[];
  const fields = [
    ...ALWAYS_FIELDS,
    ...OPTIONAL_FIELDS.filter((f) => cells.some((c) => c[f] !== undefined)),
  ];
  const below = row >= (gridProperties?.rowCount ?? Infinity);
  return [
    ...growRequests(sheet, below ? row + 1 : 0, cells.length),
    ...(below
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
              // The first row must not look like the header.
              inheritFromBefore: row > 1,
            },
          },
        ]),
    {
      updateCells: {
        start: { sheetId, rowIndex: row, columnIndex: 0 },
        rows: [{ values: cells }],
        fields: (removed.data ? fields : ["userEnteredValue"]).join(","),
      },
    },
  ];
}

function editRequests(sheet: SheetProperties, edit: DetailEdit): object[] {
  switch (edit.kind) {
    case "none":
      return [];
    case "delete":
      return deleteRequests(sheet, edit.row);
    case "insert":
      return insertRequests(sheet, edit.row, edit.removed);
    case "cells":
      return [
        ...growRequests(
          sheet,
          edit.row + 1,
          Math.max(...edit.cells.map((c) => c.col)) + 1,
        ),
        ...edit.cells.map((c) =>
          textCellRequest(sheet.sheetId, edit.row, c.col, c.value),
        ),
      ];
  }
}

/** The row's cells with their formulas, notes and formats, and the text its Name cell shows ("" when Google sent none). */
async function copyRow(
  session: SheetSession,
  sheet: SheetProperties,
  { rowIndex, cells }: RemovedDetail,
  nameCol: number,
): Promise<{ name: string; data: object[] }> {
  const width = Math.max(sheet.gridProperties?.columnCount ?? 0, cells.length);
  const n = rowIndex + 1;
  const resp = await session.client.get<RowResponse>(session.path, {
    ranges: `${quoteTitle(sheet.title)}!A${n}:${columnLetter(width - 1)}${n}`,
    fields: ROW_FIELDS,
  });
  const copies = resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
  return {
    name: copies[nameCol]?.formattedValue ?? "",
    data: copies.map((copy) => {
      const cell = { ...copy };
      delete cell.formattedValue; // read-only in the API
      return cell;
    }),
  };
}

/** Applies one change to the tab, creating the tab first when it is missing or blank. */
export async function changeDetail(
  session: SheetSession,
  op: DetailOp,
  log: RemovedLog | undefined,
): Promise<void> {
  const kept = op.type === "removeDetail" ? await log?.get(op.id) : undefined;
  for (let tries = 1; ; tries++) {
    const { sheet, newSheetId, table } = await session.readDetails();
    const { seed, table: base, edit } = planDetailOp(table, op, kept);
    if (edit.kind === "none") return;
    if (edit.kind === "delete" && op.type === "removeDetail") {
      let { removed } = edit;
      if (!seed && sheet !== undefined) {
        const { nameCol } = readDetailTab(base);
        const copy = await copyRow(session, sheet, removed, nameCol);
        if (sameDetail(copy.name, removed.name))
          removed = { ...removed, data: copy.data };
        // The row moved since the tab was read.
        else if (tries < MAX_TRIES) continue;
        else if (copy.name !== "")
          throw new TrackerError(
            "Conflict",
            "The sheet is being changed right now. Try again.",
          );
        // Else three reads agree on the row and none shows its cells: its text is kept.
      }
      // Kept before the delete is sent: its answer may never come (my-details HLD §3).
      await log?.keep(op.id, removed);
    }
    const requests =
      seed || sheet === undefined
        ? seedRequests(sheet, newSheetId, applyDetailEdit(base, edit))
        : editRequests(sheet, edit);
    return session.batchUpdate(requests, true);
  }
}
