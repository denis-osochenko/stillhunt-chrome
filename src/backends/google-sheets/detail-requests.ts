import {
  DETAILS_HEADER,
  DETAILS_TITLE,
  seedDetailsTable,
  type ExtraCell,
} from "@/tracker/details";
import { OWN_CELL_FIELDS } from "./api-types";
import { headerFormat } from "./requests";

/** Every cell of the tab is text, so nothing typed there is read as a number or formula (my-details HLD §5). */
export const TEXT_FORMAT = { type: "TEXT" } as const;

export function textCell(value: string): object {
  return {
    // No value key for "": that clears the cell and keeps the format.
    ...(value === "" ? {} : { userEnteredValue: { stringValue: value } }),
    userEnteredFormat: { numberFormat: TEXT_FORMAT },
  };
}

/** Text cells of one row, from (row, column) on; both 0-based. */
export function writeDetailCellsRequest(
  sheetId: number,
  row: number,
  column: number,
  values: string[],
): object {
  return {
    updateCells: {
      start: { sheetId, rowIndex: row, columnIndex: column },
      rows: [{ values: values.map(textCell) }],
      fields: "userEnteredValue,userEnteredFormat.numberFormat",
    },
  };
}

/** The user's own cells of a restored row, as they were read before the row was deleted. */
export function writeOwnCellsRequest(
  sheetId: number,
  row: number,
  column: number,
  cells: readonly ExtraCell[],
): object {
  const values = cells.map((c) => c.source ?? textCell(String(c.value ?? "")));
  return {
    updateCells: {
      start: { sheetId, rowIndex: row, columnIndex: column },
      rows: [{ values }],
      fields: OWN_CELL_FIELDS,
    },
  };
}

const rowRange = (sheetId: number, row: number) => ({
  sheetId,
  dimension: "ROWS",
  startIndex: row,
  endIndex: row + 1,
});

export function insertDetailRowRequest(sheetId: number, row: number): object {
  return {
    insertDimension: {
      range: rowRange(sheetId, row),
      // A row right below the header must not take the header's style.
      inheritFromBefore: row > 1,
    },
  };
}

export function deleteDetailRowRequest(sheetId: number, row: number): object {
  return { deleteDimension: { range: rowRange(sheetId, row) } };
}

/** The tab of a new tracker, for spreadsheets.create (my-details HLD §5). */
export function detailsSheet(): object {
  const [, ...seed] = seedDetailsTable();
  const header = DETAILS_HEADER.map((name) => ({
    userEnteredValue: { stringValue: name },
    userEnteredFormat: { ...headerFormat(), numberFormat: TEXT_FORMAT },
  }));
  return {
    properties: {
      title: DETAILS_TITLE,
      gridProperties: { frozenRowCount: 1 },
    },
    data: [
      {
        startRow: 0,
        startColumn: 0,
        rowData: [
          { values: header },
          ...seed.map((r) => ({ values: r.map(textCell) })),
        ],
      },
    ],
  };
}
