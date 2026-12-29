/**
 * In-memory fake of the Google Sheets API v4, only the endpoints and request
 * kinds the Sheets backend uses. Anything else throws, so a new request type
 * forces this fake (and its tests) to grow.
 *
 * Modelled behaviour: batchUpdate is atomic; writes outside the grid fail with
 * 400 like the real API; values:batchGet trims trailing blank cells and rows
 * and omits `values` for an empty tab; unknown ranges fail with 400; false
 * booleans are omitted from returned data validation rules. Data validation is
 * kept per column (rows 2 and below), which is all the backend writes.
 * Custom formulas are parsed in the spreadsheet locale, like the real API: a
 * comma-decimal locale (e.g. uk_UA) takes `;` between arguments, and a formula
 * with the other separator outside string literals fails with 400.
 */

import type { Cell } from "@/tracker/parse";

export type Json = Record<string, unknown>;

export interface FakeSheet {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
  values: Cell[][];
  formats: Array<Array<object | undefined>>;
  /** Background colour per cell as `#RRGGBB` (absent = no fill). */
  fills: Array<Array<string | undefined>>;
  conditionalFormats: Json[];
  validation: Record<number, object>;
  basicFilter?: Json;
  /** Row-1 style per column (bold, fill `#RRGGBB`, bottom border style). */
  header: Array<{ bold: boolean; fill?: string; border?: string }>;
  frozenRows: number;
  /** Formula text by "row0:col0"; `values` keeps the computed value (the FORMULA render swaps it in). */
  formulas: Record<string, string>;
  /** Everything else a cell holds, by "row0:col0", as the API returns it: note, dataValidation, textFormatRuns and the format without its number format. */
  extras: Record<string, Json>;
  /** Number format of whole columns below the header (a `repeatCell` over the column). */
  columnFormats: Record<number, object | undefined>;
  /** Text the sheet shows by "row0:col0" (a date or number format); the FORMATTED_VALUE render uses it, else the value as text. */
  shown: Record<string, string>;
}

export interface FakeSpreadsheet {
  spreadsheetId: string;
  title: string;
  locale: string;
  sheets: FakeSheet[];
}

export interface FakeSheetsOptions {
  /** Spreadsheet title (default "Job tracker"). */
  title?: string;
  /** Conditional-format formulas that are not ours, stored first, in order. */
  userRules?: string[];
  /** Stale formulas of ours, stored after the user rules. */
  ourRules?: string[];
  /** A data validation rule on the main sheet's Status column. */
  validation?: object;
  /** Grid width of the main sheet (default max(26, widest row)). */
  columnCount?: number;
  /** Title of the main (first) sheet (default "Tracker"). */
  mainTitle?: string;
  /** Spreadsheet locale (default "en_US"); decides the formula argument separator. */
  locale?: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const unsupported = (what: string): never => {
  throw new Error(`fake Sheets API: unsupported ${what}`);
};

const text = (c: Cell | undefined): string => String(c ?? "").trim();

export function letters(index0: number): string {
  let n = index0 + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function letterIndex(s: string): number {
  let n = 0;
  for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Splits `'Bob''s Jobs!'!A1` / `Tracker!A1` / `'Tracker'` into title and A1 part. */
export function parseRange(range: string): { title: string; a1?: string } {
  let title: string;
  let rest: string;
  if (range.startsWith("'")) {
    let i = 1;
    title = "";
    for (;;) {
      if (i >= range.length)
        throw new ApiError(400, `Unable to parse range: ${range}`);
      if (range[i] === "'") {
        if (range[i + 1] === "'") {
          title += "'";
          i += 2;
          continue;
        }
        break;
      }
      title += range[i];
      i++;
    }
    rest = range.slice(i + 1);
  } else {
    const bang = range.indexOf("!");
    title = bang < 0 ? range : range.slice(0, bang);
    rest = bang < 0 ? "" : range.slice(bang);
  }
  if (rest === "") return { title };
  if (!rest.startsWith("!"))
    throw new ApiError(400, `Unable to parse range: ${range}`);
  return { title, a1: rest.slice(1) };
}

const quoteIfNeeded = (title: string): string =>
  /^[A-Za-z0-9_]+$/.test(title) ? title : `'${title.replace(/'/g, "''")}'`;

export function stripFalse(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(stripFalse);
  if (o !== null && typeof o === "object") {
    const out: Json = {};
    for (const [k, v] of Object.entries(o)) {
      if (v === false) continue;
      out[k] = stripFalse(v);
    }
    return out;
  }
  return o;
}

export function cfRule(sheetId: number, formula: string): Json {
  return {
    ranges: [{ sheetId, startRowIndex: 0, startColumnIndex: 0 }],
    booleanRule: {
      condition: {
        type: "CUSTOM_FORMULA",
        values: [{ userEnteredValue: formula }],
      },
      format: {},
    },
  };
}

export function newSheet(
  sheetId: number,
  title: string,
  values: Cell[][],
  columnCount?: number,
): FakeSheet {
  const width = Math.max(0, ...values.map((r) => r.length));
  return {
    sheetId,
    title,
    rowCount: Math.max(1000, values.length),
    columnCount: columnCount ?? Math.max(26, width),
    values: values.map((r) => [...r]),
    formats: values.map(() => []),
    fills: values.map(() => []),
    conditionalFormats: [],
    validation: {},
    header: [],
    frozenRows: 0,
    formulas: {},
    extras: {},
    columnFormats: {},
    shown: {},
  };
}

export function headerCellOf(fmt: Json | undefined): {
  bold: boolean;
  fill?: string;
  border?: string;
} {
  const out: { bold: boolean; fill?: string; border?: string } = {
    bold: (fmt?.textFormat as Json | undefined)?.bold === true,
  };
  const fill = rgbToHex(fmt?.backgroundColor as Json | undefined);
  if (fill !== undefined) out.fill = fill;
  const border = (
    (fmt?.borders as Json | undefined)?.bottom as Json | undefined
  )?.style;
  if (typeof border === "string") out.border = border;
  return out;
}

export function mainOf(ss: FakeSpreadsheet): FakeSheet {
  const s =
    ss.sheets.find((x) => x.title.toLowerCase() === "tracker") ?? ss.sheets[0];
  if (!s) throw new Error("fake Sheets API: spreadsheet has no sheets");
  return s;
}

export function statusColumn(sheet: FakeSheet): number {
  return (sheet.values[0] ?? []).findIndex(
    (c) => text(c).toLowerCase() === "status",
  );
}

function sheetByTitle(ss: FakeSpreadsheet, range: string): FakeSheet {
  const { title } = parseRange(range);
  const s = ss.sheets.find((x) => x.title === title);
  if (!s) throw new ApiError(400, `Unable to parse range: ${range}`);
  return s;
}

/** A formula is stored as its text; the fake computes nothing. */
export function cellFromData(v: Json): Cell {
  const uev = v.userEnteredValue as Json | undefined;
  if (uev === undefined) return null;
  if ("formulaValue" in uev) return uev.formulaValue as string;
  if ("stringValue" in uev) return uev.stringValue as string;
  if ("numberValue" in uev) return uev.numberValue as number;
  if ("boolValue" in uev) return uev.boolValue as boolean;
  return unsupported(`userEnteredValue ${JSON.stringify(uev)}`);
}

export function rgbToHex(c: Json | undefined): string | undefined {
  if (c === undefined) return undefined;
  const part = (k: string): string =>
    Math.round(((c[k] as number | undefined) ?? 0) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${part("red")}${part("green")}${part("blue")}`.toUpperCase();
}

/** `#RRGGBB` as the API returns it: channels at 0 are omitted. */
function hexToRgb(hex: string): Json {
  const out: Json = {};
  (["red", "green", "blue"] as const).forEach((k, i) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    if (v !== 0) out[k] = v / 255;
  });
  return out;
}

export function setFill(
  sheet: FakeSheet,
  r: number,
  c: number,
  hex: string | undefined,
): void {
  while (sheet.fills.length <= r) sheet.fills.push([]);
  (sheet.fills[r] as Array<string | undefined>)[c] = hex;
}

/** Moves the "row:col" keys of the per-cell maps when rows are inserted (n > 0) or deleted (n < 0) at `start`. */
export function shiftCells(sheet: FakeSheet, start: number, n: number): void {
  const shift = <T>(map: Record<string, T>): Record<string, T> =>
    Object.fromEntries(
      Object.entries(map).flatMap(([key, v]) => {
        const [r = 0, c = 0] = key.split(":").map(Number);
        if (r < start) return [[key, v]];
        return r < start - n ? [] : [[`${r + n}:${c}`, v]];
      }),
    );
  sheet.formulas = shift(sheet.formulas);
  sheet.extras = shift(sheet.extras);
  sheet.shown = shift(sheet.shown);
}

/** One row as `sheets.data.rowData` with the fields a copy of the row needs. */
function wholeRow(sheet: FakeSheet, row0: number): Json {
  const width = Math.max(
    sheet.values[row0]?.length ?? 0,
    sheet.formats[row0]?.length ?? 0,
    ...Object.keys(sheet.extras)
      .filter((k) => k.startsWith(`${row0}:`))
      .map((k) => Number(k.split(":")[1]) + 1),
  );
  return {
    values: Array.from({ length: width }, (_, c) => {
      const key = `${row0}:${c}`;
      const v = sheet.values[row0]?.[c] ?? null;
      const formula = sheet.formulas[key];
      const { userEnteredFormat, ...extras } = structuredClone(
        sheet.extras[key] ?? {},
      ) as { userEnteredFormat?: Json };
      const numberFormat = sheet.formats[row0]?.[c];
      const value =
        formula !== undefined
          ? { formulaValue: formula }
          : typeof v === "number"
            ? { numberValue: v }
            : typeof v === "boolean"
              ? { boolValue: v }
              : v === null || v === ""
                ? undefined
                : { stringValue: v };
      return {
        ...(value ? { userEnteredValue: value } : {}),
        ...(numberFormat || userEnteredFormat
          ? {
              userEnteredFormat: {
                ...userEnteredFormat,
                ...(numberFormat ? { numberFormat } : {}),
              },
            }
          : {}),
        ...extras,
      };
    }),
  };
}

export function getSpreadsheet(
  ss: FakeSpreadsheet,
  query: Record<string, string[]>,
): Json {
  for (const k of Object.keys(query))
    if (k !== "fields" && k !== "ranges") unsupported(`query ${k}`);
  const fields = query.fields?.[0];
  if (fields === undefined)
    return unsupported("GET spreadsheet without fields");
  const ranges = query.ranges ?? [];
  if (fields.includes("userEnteredValue")) {
    const range = ranges[0] ?? "";
    const m = /^A(\d+):[A-Z]+(\d+)$/.exec(parseRange(range).a1 ?? "");
    if (!m || m[1] !== m[2] || ranges.length !== 1)
      return unsupported(`whole-row range ${range}`);
    const sheet = sheetByTitle(ss, range);
    const row0 = Number(m[1]) - 1;
    if (row0 >= sheet.rowCount)
      throw new ApiError(400, `Range (${range}) exceeds grid limits.`);
    return { sheets: [{ data: [{ rowData: [wholeRow(sheet, row0)] }] }] };
  }
  const withGrid = fields.includes("gridProperties");
  const withFormats = fields.includes("conditionalFormats");
  const withValidation = fields.includes("dataValidation");
  const withEffective = fields.includes("effectiveFormat.backgroundColor");
  const picked =
    ranges.length > 0
      ? ranges.map((range) => ({ sheet: sheetByTitle(ss, range), range }))
      : ss.sheets.map((sheet) => ({ sheet, range: undefined }));
  const properties: Json = {
    ...(fields.includes("properties.title") ? { title: ss.title } : {}),
    ...(fields.includes("properties(locale)") ? { locale: ss.locale } : {}),
  };
  return {
    ...(Object.keys(properties).length > 0 ? { properties } : {}),
    sheets: picked.map(({ sheet, range }) => {
      const out: Json = {
        properties: {
          sheetId: sheet.sheetId,
          title: sheet.title,
          ...(withGrid
            ? {
                gridProperties: {
                  rowCount: sheet.rowCount,
                  columnCount: sheet.columnCount,
                },
              }
            : {}),
        },
      };
      if (withFormats && sheet.conditionalFormats.length > 0)
        out.conditionalFormats = structuredClone(sheet.conditionalFormats);
      if (withValidation && range !== undefined) {
        const m = /^([A-Z]+)(\d+)$/.exec(parseRange(range).a1 ?? "");
        if (!m) return unsupported(`validation range ${range}`);
        const col = letterIndex(m[1] as string);
        const row0 = Number(m[2]) - 1;
        const rule = row0 >= 1 ? sheet.validation[col] : undefined;
        out.data = [
          {
            startRow: row0,
            startColumn: col,
            rowData: [
              {
                values: [rule ? { dataValidation: structuredClone(rule) } : {}],
              },
            ],
          },
        ];
      }
      if (withEffective && range !== undefined) {
        const m = /^([A-Z]+)(\d+):([A-Z]+)$/.exec(parseRange(range).a1 ?? "");
        if (!m) return unsupported(`fill range ${range}`);
        const col = letterIndex(m[1] as string);
        const row0 = Number(m[2]) - 1;
        const last = Math.max(sheet.values.length, sheet.fills.length);
        // Unpainted cells report white, as the API does.
        out.data = [
          {
            startRow: row0,
            startColumn: col,
            rowData: Array.from(
              { length: Math.max(0, last - row0) },
              (_, i) => ({
                values: [
                  {
                    effectiveFormat: {
                      backgroundColor: hexToRgb(
                        sheet.fills[row0 + i]?.[col] ?? "#FFFFFF",
                      ),
                    },
                  },
                ],
              }),
            ),
          },
        ];
      }
      return out;
    }),
  };
}

/** The text a FORMATTED_VALUE read falls back to with no display text: booleans upper case, as the real API shows them. */
const formattedText = (c: Cell | undefined): string =>
  typeof c === "boolean" ? (c ? "TRUE" : "FALSE") : String(c ?? "");

/** `values.get` of one tab (no A1 part), UNFORMATTED_VALUE or FORMULA render. */
export function valuesGet(
  ss: FakeSpreadsheet,
  range: string,
  query: Record<string, string[]>,
): Json {
  for (const k of Object.keys(query))
    if (!["valueRenderOption", "dateTimeRenderOption"].includes(k))
      unsupported(`query ${k}`);
  const render = query.valueRenderOption?.[0];
  if (
    !["FORMULA", "UNFORMATTED_VALUE", "FORMATTED_VALUE"].includes(render ?? "")
  )
    unsupported(`values.get with valueRenderOption=${render ?? ""}`);
  if (parseRange(range).a1 !== undefined)
    unsupported(`values.get of a partial range ${range}`);
  const sheet = sheetByTitle(ss, range);
  const values = sheet.values.map((row, r) => {
    const out = row.map((c, c0) =>
      render === "FORMULA"
        ? (sheet.formulas[`${r}:${c0}`] ?? c ?? "")
        : render === "FORMATTED_VALUE"
          ? (sheet.shown[`${r}:${c0}`] ?? formattedText(c))
          : (c ?? ""),
    );
    while (out.length > 0 && text(out[out.length - 1]) === "") out.pop();
    return out;
  });
  while (values.length > 0 && (values[values.length - 1] ?? []).length === 0)
    values.pop();
  const a1 = `${quoteIfNeeded(sheet.title)}!A1:${letters(sheet.columnCount - 1)}${sheet.rowCount}`;
  return values.length > 0
    ? { range: a1, majorDimension: "ROWS", values }
    : { range: a1, majorDimension: "ROWS" };
}

export function batchGet(
  ss: FakeSpreadsheet,
  query: Record<string, string[]>,
): Json {
  for (const k of Object.keys(query))
    if (!["ranges", "valueRenderOption", "dateTimeRenderOption"].includes(k))
      unsupported(`query ${k}`);
  if (query.valueRenderOption?.[0] !== "UNFORMATTED_VALUE")
    unsupported("batchGet without valueRenderOption=UNFORMATTED_VALUE");
  if (query.dateTimeRenderOption?.[0] !== "SERIAL_NUMBER")
    unsupported("batchGet without dateTimeRenderOption=SERIAL_NUMBER");
  return {
    spreadsheetId: ss.spreadsheetId,
    valueRanges: (query.ranges ?? []).map((range) => {
      if (parseRange(range).a1 !== undefined)
        unsupported(`batchGet of a partial range ${range}`);
      const sheet = sheetByTitle(ss, range);
      const values = sheet.values.map((row) => {
        const out = row.map((c) => c ?? "");
        while (out.length > 0 && text(out[out.length - 1]) === "") out.pop();
        return out;
      });
      while (
        values.length > 0 &&
        (values[values.length - 1] ?? []).length === 0
      )
        values.pop();
      const a1 = `${quoteIfNeeded(sheet.title)}!A1:${letters(sheet.columnCount - 1)}${sheet.rowCount}`;
      return values.length > 0
        ? { range: a1, majorDimension: "ROWS", values }
        : { range: a1, majorDimension: "ROWS" };
    }),
  };
}
