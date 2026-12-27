/** The My details tab in Google Sheets: one planned step becomes one batchUpdate (my-details HLD §3). */
import {
  DETAILS_TITLE,
  detailColumns,
  type DetailChange,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import {
  applyDetailStep,
  planDetailChange,
  type DetailPlan,
  type DetailStep,
} from "../ops/details-ops";
import { headerStyleRequests } from "./format-requests";
import { quoteTitle, type SheetProperties } from "./mapping";
import { cellData, updateRowCellsRequests, writeRowsRequest } from "./requests";
import type { DetailCopy } from "../types";
import type { SheetSession, State } from "./sheet-state";

/** What a removed row keeps, read before the removal and written back by Undo. */
const ROW_FIELDS =
  "userEnteredValue,userEnteredFormat,note,dataValidation,textFormatRuns";

type CellData = Record<string, unknown>;

/** Name and Value as plain text, so a "+48…" or "0048…" typed by hand stays as typed (my-details HLD §4.6). */
export const plainTextRequest = (sheetId: number): object => ({
  repeatCell: {
    range: {
      sheetId,
      startRowIndex: 1,
      startColumnIndex: 0,
      endColumnIndex: 2,
    },
    cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } },
    fields: "userEnteredFormat.numberFormat",
  },
});

const addDimension = (
  sheetId: number,
  dimension: "ROWS" | "COLUMNS",
  length: number,
): object[] =>
  length > 0 ? [{ appendDimension: { sheetId, dimension, length } }] : [];

/** Grows the grid to hold `rows` and `columns`; a write outside the grid is refused. */
const fitGrid = (
  { sheetId, gridProperties: grid }: SheetProperties,
  rows: number,
  columns: number,
): object[] => [
  ...addDimension(sheetId, "ROWS", rows - (grid?.rowCount ?? rows)),
  ...addDimension(sheetId, "COLUMNS", columns - (grid?.columnCount ?? columns)),
];

/** The first content of a missing or blank tab, the change included. */
function seedRequests(state: State, { base, step }: DetailPlan): object[] {
  const rows = applyDetailStep(base, step);
  const id = state.details?.sheetId ?? Math.max(0, ...state.sheetIds) + 1;
  const place = state.details
    ? fitGrid(state.details, rows.length, 2)
    : [
        { addSheet: { properties: { sheetId: id, title: DETAILS_TITLE } } },
        ...headerStyleRequests(id, 2),
      ];
  return [...place, plainTextRequest(id), writeRowsRequest(id, 0, 0, rows)];
}

function stepRequests(sheet: SheetProperties, step: DetailStep): object[] {
  const { sheetId } = sheet;
  const rowCount = sheet.gridProperties?.rowCount;
  switch (step.type) {
    case "none":
      return [];
    case "cell":
      return [
        ...fitGrid(sheet, step.row + 1, step.col + 1),
        ...updateRowCellsRequests(sheetId, step.row, [step]),
      ];
    case "append":
      return [
        ...fitGrid(sheet, step.row + 1, step.cells.length),
        ...updateRowCellsRequests(
          sheetId,
          step.row,
          step.cells.flatMap((value, col) => (value ? [{ col, value }] : [])),
        ),
      ];
    case "delete":
      return [
        // Google refuses to delete the last row below the frozen header.
        ...addDimension(sheetId, "ROWS", (rowCount ?? 3) <= 2 ? 1 : 0),
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: "ROWS",
              startIndex: step.row,
              endIndex: step.row + 1,
            },
          },
        },
      ];
    case "insert": {
      const values = step.cells
        .slice(0, sheet.gridProperties?.columnCount)
        .map((c) =>
          typeof c === "object"
            ? ((c ?? {}) as CellData)
            : cellData(c as Cell, false),
        );
      const exact = step.cells.some((c) => typeof c === "object" && c !== null);
      const atEnd = rowCount !== undefined && step.row >= rowCount;
      return [
        atEnd
          ? { appendDimension: { sheetId, dimension: "ROWS", length: 1 } }
          : {
              insertDimension: {
                range: {
                  sheetId,
                  dimension: "ROWS",
                  startIndex: step.row,
                  endIndex: step.row + 1,
                },
                // The row above looks like a detail, unless it is the header.
                inheritFromBefore: step.row > 1,
              },
            },
        {
          updateCells: {
            start: { sheetId, rowIndex: step.row, columnIndex: 0 },
            rows: [{ values }],
            fields: exact ? ROW_FIELDS : "userEnteredValue",
          },
        },
      ];
    }
  }
}

/** The row's cells as Google holds them, for Undo; its plain cells when Google does not give them. */
async function rowCells(
  session: SheetSession,
  sheet: SheetProperties,
  table: Cell[][],
  row: number,
): Promise<unknown[]> {
  const plain = table[row] ?? [];
  try {
    const resp = await session.client.get<{
      sheets?: Array<{
        data?: Array<{ rowData?: Array<{ values?: CellData[] }> }>;
      }>;
    }>(session.path, {
      ranges: `${quoteTitle(sheet.title)}!${row + 1}:${row + 1}`,
      fields: `sheets(data(rowData(values(${ROW_FIELDS}))))`,
    });
    const cells = resp.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? [];
    const name = cells[detailColumns(table[0]).name];
    return name?.userEnteredValue === undefined ? plain : cells;
  } catch (e) {
    // Offline and the like: the removal cannot run either. A refused read must not stop it.
    if (!(e instanceof TrackerError) || e.code !== "Unknown") throw e;
    console.warn("Could not read the removed row's formats", e);
    return plain;
  }
}

const isOther = (cell: unknown, name: string): boolean => {
  const text = (cell as { userEnteredValue?: { stringValue?: string } } | null)
    ?.userEnteredValue?.stringValue;
  return text !== undefined && fold(text) !== fold(name);
};

/** Runs one change on a fresh read of the tab; see `TrackerBackend.changeDetails`. */
export async function changeDetails(
  session: SheetSession,
  change: DetailChange,
  copy?: DetailCopy,
  again = false,
): Promise<void> {
  const state = await session.read(true); // fresh grid size and tab id
  if (state.mainIsDetails)
    throw new TrackerError(
      "SchemaInvalid",
      `The ${DETAILS_TITLE} tab holds your jobs. Rename it to keep your details in a tab of that name.`,
    );
  const table = state.doc.tables.details ?? [];
  const plan = planDetailChange(table, change, copy?.kept);
  if (plan.step.type === "none") return;
  if (plan.renamed) await copy?.keep({ renamed: plan.renamed });
  if (plan.seeded || state.details === undefined) {
    if (plan.removed)
      await copy?.keep({ removed: { ...plan.removed, cells: [] } });
    return session.batchUpdate(seedRequests(state, plan), true);
  }
  if (plan.removed) {
    const { row, name } = plan.removed;
    const cells = await rowCells(session, state.details, table, row);
    // The later read shows another detail there: rows moved in between, so look again.
    if (!again && isOther(cells[detailColumns(table[0]).name], name))
      return changeDetails(session, change, copy, true);
    // Kept before the row goes: the answer to the removal may be lost.
    await copy?.keep({ removed: { ...plan.removed, cells } });
  }
  await session.batchUpdate(stepRequests(state.details, plan.step), true);
}
