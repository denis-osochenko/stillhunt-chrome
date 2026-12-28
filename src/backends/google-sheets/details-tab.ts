/** Writes of the My details tab (my-details HLD §4): the pure op's steps turned into batchUpdate requests. */
import {
  DETAIL_VALUE_COLUMN,
  DETAILS_TITLE,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import {
  changeDetails,
  type DetailsEdit,
  type DetailStep,
} from "../ops/details-ops";
import { headerStyleRequests } from "./format-requests";
import type { SheetProperties } from "./mapping";
import { writeRowsRequest, writeTextCellRequest } from "./requests";
import type { SheetSession, State } from "./sheet-state";

type Write = Extract<DetailStep, { type: "write" }>;

/** One request per cell, so a change writes that cell and nothing beside it; a value is written as plain text. */
function cellRequests(sheetId: number, step: Write, header: boolean): object[] {
  return step.cells.map((cell, i) => {
    const column = step.column + i;
    const asText =
      !header &&
      column === DETAIL_VALUE_COLUMN &&
      (cell === null || typeof cell === "string");
    return asText
      ? writeTextCellRequest(sheetId, step.row, column, cell ?? "")
      : writeRowsRequest(sheetId, step.row, column, [[cell]]);
  });
}

const rowRange = (sheetId: number, row: number): object => ({
  sheetId,
  dimension: "ROWS",
  startIndex: row,
  endIndex: row + 1,
});

/** Rows and columns the grid lacks for the writes, appended first; a write outside the grid is refused. */
function growRequests(sheet: SheetProperties, writes: Write[]): object[] {
  const out: object[] = [];
  const { rowCount, columnCount } = sheet.gridProperties ?? {};
  const rows = Math.max(0, ...writes.map((w) => w.row + 1));
  const columns = Math.max(0, ...writes.map((w) => w.column + w.cells.length));
  if (rowCount !== undefined && rows > rowCount)
    out.push({
      appendDimension: {
        sheetId: sheet.sheetId,
        dimension: "ROWS",
        length: rows - rowCount,
      },
    });
  if (columnCount !== undefined && columns > columnCount)
    out.push({
      appendDimension: {
        sheetId: sheet.sheetId,
        dimension: "COLUMNS",
        length: columns - columnCount,
      },
    });
  return out;
}

/** A restored row written as it was entered: formulas and formats of its extra columns included. */
const enteredRowRequest = (
  sheetId: number,
  row: number,
  entered: unknown[],
): object => ({
  updateCells: {
    start: { sheetId, rowIndex: row, columnIndex: 0 },
    rows: [{ values: entered }],
    fields: "userEnteredValue,userEnteredFormat",
  },
});

/** A removed row needs more than its values when a column beyond Name and Value holds anything. */
const hasExtraCells = (cells: Cell[]): boolean =>
  cells.some(
    (c, i) => i > DETAIL_VALUE_COLUMN && c !== null && String(c) !== "",
  );

/**
 * The requests that store `edit`, and whether they change the tab list or a grid size. `entered` is what a
 * restored row held as entered; with it the row is written back in one request instead of value by value.
 */
export function detailRequests(
  state: Pick<State, "detailsTab" | "sheetIds">,
  edit: DetailsEdit,
  entered?: unknown[],
): { requests: object[]; structural: boolean } {
  let sheet = state.detailsTab;
  const requests: object[] = [];
  let structural = false;
  let steps = edit.steps;
  if (edit.seeded) {
    // The first change: the whole tab, header and predefined names included.
    steps = edit.table.map((cells: Cell[], row) => ({
      type: "write",
      row,
      column: 0,
      cells,
    }));
    if (sheet === undefined) {
      sheet = {
        sheetId: Math.max(0, ...state.sheetIds) + 1,
        title: DETAILS_TITLE,
      };
      requests.push({ addSheet: { properties: sheet } });
      requests.push(
        ...headerStyleRequests(sheet.sheetId, edit.table[0]?.length || 1),
      );
      structural = true;
    }
  }
  if (sheet === undefined) return { requests, structural };
  const { sheetId } = sheet;
  // A restored row is inserted before it is written, so only writes without an insert can fall outside the grid.
  if (!steps.some((s) => s.type === "insertRow")) {
    const grow = growRequests(
      sheet,
      steps.filter((s): s is Write => s.type === "write"),
    );
    requests.push(...grow);
    structural ||= grow.length > 0;
  }
  const inserted = steps.find((s) => s.type === "insertRow")?.row;
  for (const step of steps) {
    if (step.type === "write")
      requests.push(
        ...(entered !== undefined && step.row === inserted
          ? [enteredRowRequest(sheetId, step.row, entered)]
          : cellRequests(sheetId, step, edit.seeded && step.row === 0)),
      );
    else if (step.type === "deleteRow") {
      requests.push({
        deleteDimension: { range: rowRange(sheetId, step.row) },
      });
      structural = true;
    } else {
      const rowCount = sheet.gridProperties?.rowCount;
      requests.push(
        rowCount !== undefined && step.row >= rowCount
          ? // Past the last grid row there is nothing to insert before: the grid grows instead.
            { appendDimension: { sheetId, dimension: "ROWS", length: 1 } }
          : {
              // Below the header a new row takes the format of the row above it, so its value stays plain text.
              insertDimension: {
                range: rowRange(sheetId, step.row),
                inheritFromBefore: step.row > 1,
              },
            },
      );
      structural = true;
    }
  }
  return { requests, structural };
}

/** Fresh read → pure op → one batchUpdate, or none when nothing changes. */
export async function changeDetailOnce(
  session: SheetSession,
  change: DetailChange,
): Promise<RemovedDetail | null> {
  const state = await session.read();
  // SchemaInvalid / Duplicate / RowNotFound
  const edit = changeDetails(state.doc.tables.details, change);
  const { requests, structural } = detailRequests(
    state,
    edit,
    change.kind === "restore" ? change.entered : undefined,
  );
  // Before the row goes: its values alone would bring a formula back as its result and a date as a bare number.
  const entered =
    edit.removed !== undefined &&
    state.detailsTab !== undefined &&
    hasExtraCells(edit.removed.cells)
      ? await session.readEntered(state.detailsTab, edit.removed.row)
      : undefined;
  await session.batchUpdate(requests, structural);
  if (edit.removed === undefined) return null;
  return entered === undefined ? edit.removed : { ...edit.removed, entered };
}
