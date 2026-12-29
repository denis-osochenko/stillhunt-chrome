/** `spreadsheets.batchUpdate`: the request kinds, applied all or none. */
import {
  ApiError,
  type CellData,
  type Dimension,
  type DimensionRange,
  type GridRange,
  IGNORED,
  type Json,
  type Sheet,
  type Spreadsheet,
  newSheet,
  setCell,
} from "./sheets-model";
import { type Mask, parseMask, sheetProperties } from "./sheets-read";

// --- spreadsheets.batchUpdate ---

export function sheetById(book: Spreadsheet, id = 0): Sheet {
  const sheet = book.sheets.find((s) => s.sheetId === id);
  if (!sheet) throw new ApiError(`No grid with id: ${id}`);
  return sheet;
}

/** Copies the masked parts of `from` onto `to`; a masked part that `from` lacks is cleared. */
export function writeMasked(to: Json, from: Json, mask: Mask): void {
  if (mask.has("*")) {
    for (const key of new Set([...Object.keys(to), ...Object.keys(from)]))
      writeMasked(to, from, new Map([[key, new Map()]]));
    return;
  }
  for (const [key, below] of mask) {
    if (below.size === 0) {
      if (from[key] === undefined) Reflect.deleteProperty(to, key);
      else to[key] = structuredClone(from[key]);
    } else {
      const next = { ...(to[key] as Json | undefined) };
      writeMasked(next, (from[key] as Json | undefined) ?? {}, below);
      if (Object.keys(next).length > 0) to[key] = next;
      else Reflect.deleteProperty(to, key);
    }
  }
}

export function writeCell(
  sheet: Sheet,
  r: number,
  c: number,
  data: CellData | undefined,
  fields: string,
): void {
  const cell = { ...sheet.cells[r]?.[c] } as Json;
  writeMasked(cell, (data ?? {}) as Json, parseMask(fields));
  setCell(sheet, r, c, cell);
}

export function bounds(sheet: Sheet, range: GridRange) {
  const b = {
    r0: range.startRowIndex ?? 0,
    r1: range.endRowIndex ?? sheet.rowCount,
    c0: range.startColumnIndex ?? 0,
    c1: range.endColumnIndex ?? sheet.columnCount,
  };
  if (b.r1 > sheet.rowCount || b.c1 > sheet.columnCount)
    throw new ApiError("Range exceeds grid limits");
  return b;
}

export const sizeOf = (sheet: Sheet, dimension: Dimension): number =>
  dimension === "ROWS" ? sheet.rowCount : sheet.columnCount;

/** Inserts, deletes or appends whole rows or columns, keeping the grid size in step. */
export function splice(
  sheet: Sheet,
  dimension: Dimension,
  at: number,
  remove: number,
  add: unknown[],
): unknown[] {
  const grow = add.length - remove;
  const cut = <T>(list: T[], items: T[]): T[] => {
    if (list.length < at) list.length = at;
    return list.splice(at, remove, ...items);
  };
  if (dimension === "ROWS") {
    sheet.rowCount += grow;
    return cut(
      sheet.cells,
      add.map((row) => (row ?? []) as CellData[]),
    );
  }
  sheet.columnCount += grow;
  const removed: unknown[][] = [];
  for (let r = 0; r < sheet.cells.length; r++)
    removed[r] = cut(
      (sheet.cells[r] ??= []),
      add.map((col) => (col as CellData[] | undefined)?.[r] as CellData),
    );
  return Array.from({ length: remove }, (_, c) => removed.map((r) => r[c]));
}

export function checkRange(sheet: Sheet, range: DimensionRange): number {
  const size = sizeOf(sheet, range.dimension);
  if (
    !(range.startIndex >= 0) ||
    !(range.endIndex > range.startIndex) ||
    range.endIndex > size
  )
    throw new ApiError(
      `Invalid dimension range ${range.startIndex}-${range.endIndex}`,
    );
  return range.endIndex - range.startIndex;
}

/** Each kind reads its own part of the request; the shapes are the API's. */
export type Handler = (book: Spreadsheet, body: never) => unknown;

export const REQUESTS: Record<string, Handler> = {
  addSheet(
    book,
    body: {
      properties?: {
        sheetId?: number;
        title?: string;
        index?: number;
        gridProperties?: Partial<Sheet>;
      };
    },
  ) {
    const p = body.properties ?? {};
    const title = p.title ?? `Sheet${book.sheets.length + 1}`;
    const id =
      p.sheetId ?? Math.max(0, ...book.sheets.map((s) => s.sheetId)) + 1;
    if (book.sheets.some((s) => s.title.toLowerCase() === title.toLowerCase()))
      throw new ApiError(`A sheet with the name "${title}" already exists.`);
    if (book.sheets.some((s) => s.sheetId === id))
      throw new ApiError(`A sheet with the id ${id} already exists.`);
    const sheet = newSheet(id, title, p.gridProperties);
    const index = p.index ?? book.sheets.length;
    book.sheets.splice(index, 0, sheet);
    return { addSheet: { properties: sheetProperties(sheet, index) } };
  },
  updateSheetProperties(
    book,
    body: {
      properties: {
        sheetId?: number;
        title?: string;
        gridProperties?: Partial<Sheet>;
      };
      fields: string;
    },
  ) {
    const sheet = sheetById(book, body.properties.sheetId);
    const mask = parseMask(body.fields);
    if (mask.has("title")) sheet.title = body.properties.title ?? sheet.title;
    const wanted = mask.get("gridProperties");
    for (const key of ["rowCount", "columnCount", "frozenRowCount"] as const)
      if (wanted?.has(key))
        sheet[key] = body.properties.gridProperties?.[key] ?? 0;
  },
  updateCells(
    book,
    body: {
      start?: { sheetId?: number; rowIndex?: number; columnIndex?: number };
      range?: GridRange;
      rows?: { values?: CellData[] }[];
      fields: string;
    },
  ) {
    if (!body.fields) throw new ApiError("updateCells needs `fields`");
    const rows = body.rows ?? [];
    if (body.range) {
      const sheet = sheetById(book, body.range.sheetId);
      const b = bounds(sheet, body.range);
      for (let r = b.r0; r < b.r1; r++)
        for (let c = b.c0; c < b.c1; c++)
          writeCell(
            sheet,
            r,
            c,
            rows[r - b.r0]?.values?.[c - b.c0],
            body.fields,
          );
      return;
    }
    const sheet = sheetById(book, body.start?.sheetId);
    rows.forEach((row, r) =>
      (row.values ?? []).forEach((data, c) =>
        writeCell(
          sheet,
          (body.start?.rowIndex ?? 0) + r,
          (body.start?.columnIndex ?? 0) + c,
          data,
          body.fields,
        ),
      ),
    );
  },
  appendCells(
    book,
    body: {
      sheetId?: number;
      rows?: { values?: CellData[] }[];
      fields: string;
    },
  ) {
    const sheet = sheetById(book, body.sheetId);
    let next = sheet.cells.length;
    while (next > 0 && !sheet.cells[next - 1]?.some((c) => c?.userEnteredValue))
      next--;
    for (const row of body.rows ?? []) {
      if (next >= sheet.rowCount) sheet.rowCount = next + 1;
      (row.values ?? []).forEach((data, c) =>
        writeCell(sheet, next, c, data, body.fields),
      );
      next++;
    }
  },
  repeatCell(book, body: { range: GridRange; cell: CellData; fields: string }) {
    const sheet = sheetById(book, body.range.sheetId);
    const b = bounds(sheet, body.range);
    for (let r = b.r0; r < b.r1; r++)
      for (let c = b.c0; c < b.c1; c++)
        writeCell(sheet, r, c, body.cell, body.fields);
  },
  setDataValidation(book, body: { range: GridRange; rule?: unknown }) {
    const sheet = sheetById(book, body.range.sheetId);
    const b = bounds(sheet, body.range);
    for (let r = b.r0; r < b.r1; r++)
      for (let c = b.c0; c < b.c1; c++)
        writeCell(sheet, r, c, { dataValidation: body.rule }, "dataValidation");
  },
  insertDimension(
    book,
    {
      range,
      inheritFromBefore,
    }: { range: DimensionRange; inheritFromBefore?: boolean },
  ) {
    const sheet = sheetById(book, range.sheetId);
    const size = sizeOf(sheet, range.dimension);
    const count = range.endIndex - range.startIndex;
    if (
      !(count > 0) ||
      !(range.startIndex >= 0) ||
      range.startIndex > size ||
      (!inheritFromBefore && range.startIndex === size) ||
      (inheritFromBefore && range.startIndex === 0)
    )
      throw new ApiError("Invalid insertDimension range");
    splice(
      sheet,
      range.dimension,
      range.startIndex,
      0,
      Array(count).fill(undefined),
    );
  },
  appendDimension(
    book,
    body: { sheetId?: number; dimension: Dimension; length: number },
  ) {
    const sheet = sheetById(book, body.sheetId);
    if (!(body.length > 0)) throw new ApiError("length must be positive");
    if (body.dimension === "ROWS") sheet.rowCount += body.length;
    else sheet.columnCount += body.length;
  },
  deleteDimension(book, { range }: { range: DimensionRange }) {
    const sheet = sheetById(book, range.sheetId);
    const count = checkRange(sheet, range);
    const frozen = range.dimension === "ROWS" ? sheet.frozenRowCount : 0;
    if (count >= sizeOf(sheet, range.dimension) - frozen)
      throw new ApiError(
        "Sorry, it is not possible to delete all non-frozen rows or columns.",
      );
    splice(sheet, range.dimension, range.startIndex, count, []);
  },
  moveDimension(
    book,
    body: { source: DimensionRange; destinationIndex: number },
  ) {
    const { source, destinationIndex: to } = body;
    const sheet = sheetById(book, source.sheetId);
    const count = checkRange(sheet, source);
    if (!(to >= 0) || to > sizeOf(sheet, source.dimension))
      throw new ApiError("Invalid destinationIndex");
    if (to >= source.startIndex && to <= source.endIndex) return;
    const moved = splice(sheet, source.dimension, source.startIndex, count, []);
    const at = to > source.startIndex ? to - count : to;
    // A hole past the last stored row still moves as an empty one.
    splice(
      sheet,
      source.dimension,
      at,
      0,
      Array.from({ length: count }, (_, i) => moved[i]),
    );
  },
};

/** All requests or none, as the API does it. */
export function batchUpdate(book: Spreadsheet, requests: Json[]): Json {
  const draft = structuredClone(book);
  const replies = requests.map((request) => {
    const [kind = "", ...more] = Object.keys(request);
    const body = request[kind] as never;
    if (more.length === 0 && IGNORED.has(kind)) return {};
    const handler = Object.hasOwn(REQUESTS, kind) ? REQUESTS[kind] : undefined;
    if (!handler || more.length > 0)
      throw new UnknownRequest(`batchUpdate request "${kind}"`);
    return handler(draft, body) ?? {};
  });
  book.sheets = draft.sheets;
  return { spreadsheetId: book.id, replies };
}

export class UnknownRequest extends ApiError {}
