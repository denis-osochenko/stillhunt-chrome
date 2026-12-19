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
import type { Cell, TrackerTables } from "../../src/tracker/parse";
import { must } from "../helpers/must";

type Json = Record<string, unknown>;

interface FakeSheet {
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
  /** Text the sheet shows by "row0:col0" (a date or number format); the FORMATTED_VALUE render uses it, else the value as text. */
  shown: Record<string, string>;
}

interface FakeSpreadsheet {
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

// Kept independent of the production code on purpose: a hand-picked sample of
// comma-decimal locales, whose formulas Google parses with `;` between arguments.
const SEMICOLON_LOCALES = new Set([
  "uk_UA",
  "de_DE",
  "fr_FR",
  "pl_PL",
  "ru_RU",
  "es_ES",
  "it_IT",
  "pt_BR",
]);

function separatorsOutsideStrings(formula: string): Set<string> {
  const out = new Set<string>();
  let inString = false;
  for (const ch of formula) {
    if (ch === '"') inString = !inString;
    else if (!inString && (ch === "," || ch === ";")) out.add(ch);
  }
  return out;
}

function checkFormulaLocale(ss: FakeSpreadsheet, formula: string): void {
  const wrong = SEMICOLON_LOCALES.has(ss.locale) ? "," : ";";
  if (separatorsOutsideStrings(formula).has(wrong))
    throw new ApiError(
      400,
      `Invalid ConditionValue.userEnteredValue: ${formula} for ConditionType: CUSTOM_FORMULA`,
    );
}

export interface FakeCall {
  method: string;
  path: string;
  query: Record<string, string[]>;
  body?: unknown;
}

export interface FakeSheetsApi {
  spreadsheetId: string;
  fetch: typeof fetch;
  /** Stored values (raw, cleared cells are null) of the main, Statuses, Settings and Categories tabs; missing tabs are absent. */
  tables(id?: string): TrackerTables;
  /** Stored background colours (`#RRGGBB` or null) of column `col0` from row 2 down, for the named tab. */
  fills(title: string, col0: number, id?: string): Array<string | null>;
  /** Paints (or, with null, clears) one cell's background; `row0`/`col0` are zero-based. */
  setFill(
    title: string,
    row0: number,
    col0: number,
    hex: string | null,
    id?: string,
  ): void;
  /** Conditional-format formulas of the main sheet, in priority order. */
  rules(id?: string): Array<{ formula: string; ranges: Json[] }>;
  /** Validation rule on the main sheet's Status column, as the API returns it. */
  validation(id?: string): object | null;
  /** Validation rule on column `col0` (rows 2 and below) of the named tab, or null. */
  validationAt(title: string, col0: number, id?: string): object | null;
  /** Sets a validation rule on column `col0` (rows 2 and below) of the named tab, as a user edit would. */
  setValidationAt(title: string, col0: number, rule: object, id?: string): void;
  /** Row-1 style of the named tab: per-column bold/fill/border plus the frozen row count. */
  headerStyle(
    title: string,
    id?: string,
  ): {
    frozenRows: number;
    cells: Array<{ bold: boolean; fill?: string; border?: string }>;
  };
  /** The main sheet's basic filter range, as sent, or null. */
  basicFilter(id?: string): object | null;
  /** Drive `capabilities.canEdit` served for the spreadsheet (default true). */
  setCanEdit(id: string, canEdit: boolean): void;
  /** The next request fails with this HTTP status (queued). */
  failNext(status: number): void;
  /** The next request whose path ends with `suffix` fails with this status. */
  failOn(suffix: string, status: number): void;
  sheetTitles(id?: string): string[];
  numberFormat(row0: number, col0: number, id?: string): object | undefined;
  deleteSheet(title: string, id?: string): void;
  /** Deletes a tab and recreates it, contents kept, under a new sheetId (as a user undo/copy would). */
  recreateSheet(title: string, id?: string): void;
  setNumberFormat(
    row0: number,
    col0: number,
    format: object,
    id?: string,
  ): void;
  sheetId(title: string, id?: string): number;
  /** Marks a main-sheet cell as a formula (zero-based); its stored value stays the computed one. */
  setFormula(row0: number, col0: number, formula: string, id?: string): void;
  /** Sets the text a main-sheet cell shows in the FORMATTED_VALUE render (zero-based); its stored value stays raw. */
  setShown(row0: number, col0: number, shown: string, id?: string): void;
  calls: FakeCall[];
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const unsupported = (what: string): never => {
  throw new Error(`fake Sheets API: unsupported ${what}`);
};

const text = (c: Cell | undefined): string => String(c ?? "").trim();

function letters(index0: number): string {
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
function parseRange(range: string): { title: string; a1?: string } {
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

function stripFalse(o: unknown): unknown {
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

function cfRule(sheetId: number, formula: string): Json {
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

function newSheet(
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
    shown: {},
  };
}

function headerCellOf(fmt: Json | undefined): {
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

function mainOf(ss: FakeSpreadsheet): FakeSheet {
  const s =
    ss.sheets.find((x) => x.title.toLowerCase() === "tracker") ?? ss.sheets[0];
  if (!s) throw new Error("fake Sheets API: spreadsheet has no sheets");
  return s;
}

function statusColumn(sheet: FakeSheet): number {
  return (sheet.values[0] ?? []).findIndex(
    (c) => text(c).toLowerCase() === "status",
  );
}

function sheetById(ss: FakeSpreadsheet, sheetId: unknown): FakeSheet {
  const s = ss.sheets.find((x) => x.sheetId === sheetId);
  if (!s) throw new ApiError(400, `No grid with id: ${String(sheetId)}`);
  return s;
}

function sheetByTitle(ss: FakeSpreadsheet, range: string): FakeSheet {
  const { title } = parseRange(range);
  const s = ss.sheets.find((x) => x.title === title);
  if (!s) throw new ApiError(400, `Unable to parse range: ${range}`);
  return s;
}

function cellFromData(v: Json): Cell {
  const uev = v.userEnteredValue as Json | undefined;
  if (uev === undefined) return null;
  if ("formulaValue" in uev) return unsupported("formulaValue");
  if ("stringValue" in uev) return uev.stringValue as string;
  if ("numberValue" in uev) return uev.numberValue as number;
  if ("boolValue" in uev) return uev.boolValue as boolean;
  return unsupported(`userEnteredValue ${JSON.stringify(uev)}`);
}

function setCell(sheet: FakeSheet, r: number, c: number, v: Cell): void {
  while (sheet.values.length <= r) sheet.values.push([]);
  while (sheet.formats.length <= r) sheet.formats.push([]);
  const row = sheet.values[r] as Cell[];
  while (row.length <= c) row.push(null);
  row[c] = v;
}

const UPDATE_FIELDS = new Set([
  "userEnteredValue",
  "userEnteredFormat.numberFormat",
  "userEnteredFormat.backgroundColor",
]);

function rgbToHex(c: Json | undefined): string | undefined {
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

function setFill(
  sheet: FakeSheet,
  r: number,
  c: number,
  hex: string | undefined,
): void {
  while (sheet.fills.length <= r) sheet.fills.push([]);
  (sheet.fills[r] as Array<string | undefined>)[c] = hex;
}

function applyRequest(ss: FakeSpreadsheet, req: Json): Json {
  const kinds = Object.keys(req);
  if (kinds.length !== 1) return unsupported(`request ${kinds.join("+")}`);
  const kind = kinds[0] as string;
  const r = req[kind] as Json;
  switch (kind) {
    case "insertDimension": {
      const range = r.range as Json;
      if (range.dimension !== "ROWS")
        return unsupported(`insertDimension ${String(range.dimension)}`);
      const sheet = sheetById(ss, range.sheetId);
      const start = range.startIndex as number;
      const n = (range.endIndex as number) - start;
      if (start > sheet.rowCount || n <= 0)
        throw new ApiError(400, "insertDimension out of range");
      if (start <= sheet.values.length) {
        // New rows inherit formats from the row after (or before, with inheritFromBefore).
        const from = r.inheritFromBefore === true ? start - 1 : start;
        const inherited = sheet.formats[from] ?? [];
        sheet.values.splice(start, 0, ...Array.from({ length: n }, () => []));
        sheet.formats.splice(
          start,
          0,
          ...Array.from({ length: n }, () => structuredClone(inherited)),
        );
      }
      sheet.rowCount += n;
      return {};
    }
    case "moveDimension": {
      const src = r.source as Json;
      if (src.dimension !== "ROWS")
        return unsupported(`moveDimension ${String(src.dimension)}`);
      const sheet = sheetById(ss, src.sheetId);
      const start = src.startIndex as number;
      const end = src.endIndex as number;
      const dest = r.destinationIndex as number;
      if (
        start < 0 ||
        end <= start ||
        end > sheet.rowCount ||
        dest < 0 ||
        dest > sheet.rowCount ||
        (dest > start && dest < end)
      )
        throw new ApiError(400, "moveDimension out of range");
      // Values, number formats and fills travel with their rows.
      for (const grid of [sheet.values, sheet.formats, sheet.fills] as Array<
        unknown[]
      >) {
        while (grid.length < Math.max(end, dest)) grid.push([]);
        const moved = grid.splice(start, end - start);
        grid.splice(dest > start ? dest - moved.length : dest, 0, ...moved);
      }
      return {};
    }
    case "appendDimension": {
      const sheet = sheetById(ss, r.sheetId);
      const length = r.length as number;
      if (r.dimension === "ROWS") sheet.rowCount += length;
      else if (r.dimension === "COLUMNS") sheet.columnCount += length;
      else return unsupported(`appendDimension ${String(r.dimension)}`);
      return {};
    }
    case "updateCells": {
      const start = r.start as Json;
      const sheet = sheetById(ss, start.sheetId);
      const fields = String(r.fields).split(",");
      if (!fields.every((f) => UPDATE_FIELDS.has(f)))
        return unsupported(`updateCells fields ${String(r.fields)}`);
      const withValue = fields.includes("userEnteredValue");
      const withFormat = fields.includes("userEnteredFormat.numberFormat");
      const withFill = fields.includes("userEnteredFormat.backgroundColor");
      const rows = r.rows as Array<{ values?: Json[] }>;
      rows.forEach((row, dr) => {
        (row.values ?? []).forEach((v, dc) => {
          const ri = (start.rowIndex as number) + dr;
          const ci = (start.columnIndex as number) + dc;
          if (ri >= sheet.rowCount || ci >= sheet.columnCount)
            throw new ApiError(
              400,
              `Range (${sheet.title}!${letters(ci)}${ri + 1}) exceeds grid limits.`,
            );
          if (withValue) setCell(sheet, ri, ci, cellFromData(v));
          if (withFill)
            setFill(
              sheet,
              ri,
              ci,
              rgbToHex(
                (v.userEnteredFormat as Json | undefined)?.backgroundColor as
                  Json | undefined,
              ),
            );
          if (withFormat) {
            setCell(sheet, ri, ci, sheet.values[ri]?.[ci] ?? null);
            const fmtRow = sheet.formats[ri] as Array<object | undefined>;
            fmtRow[ci] = (v.userEnteredFormat as Json | undefined)
              ?.numberFormat as object | undefined;
          }
        });
      });
      return {};
    }
    case "addSheet": {
      const props = r.properties as Json;
      const title = String(props.title);
      if (ss.sheets.some((s) => s.title.toLowerCase() === title.toLowerCase()))
        throw new ApiError(
          400,
          `A sheet with the name "${title}" already exists.`,
        );
      const sheetId =
        (props.sheetId as number | undefined) ??
        Math.max(0, ...ss.sheets.map((s) => s.sheetId)) + 1;
      if (ss.sheets.some((s) => s.sheetId === sheetId))
        throw new ApiError(400, `Sheet id ${sheetId} is already in use.`);
      const sheet = newSheet(sheetId, title, []);
      ss.sheets.push(sheet);
      return {
        addSheet: {
          properties: {
            sheetId,
            title,
            index: ss.sheets.length - 1,
            gridProperties: {
              rowCount: sheet.rowCount,
              columnCount: sheet.columnCount,
            },
          },
        },
      };
    }
    case "repeatCell": {
      const range = r.range as Json;
      const sheet = sheetById(ss, range.sheetId);
      if (
        range.startRowIndex !== 0 ||
        range.endRowIndex !== 1 ||
        range.startColumnIndex !== 0 ||
        String(r.fields) !==
          "userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColor,userEnteredFormat.borders.bottom"
      )
        return unsupported(`repeatCell ${JSON.stringify(r)}`);
      const fmt = (r.cell as Json).userEnteredFormat as Json;
      for (let c = 0; c < (range.endColumnIndex as number); c++)
        sheet.header[c] = headerCellOf(fmt);
      return {};
    }
    case "updateSheetProperties": {
      const props = r.properties as Json;
      const sheet = sheetById(ss, props.sheetId);
      if (String(r.fields) !== "gridProperties.frozenRowCount")
        return unsupported(`updateSheetProperties ${String(r.fields)}`);
      sheet.frozenRows = (props.gridProperties as Json)
        .frozenRowCount as number;
      return {};
    }
    case "addConditionalFormatRule": {
      const rule = r.rule as Json;
      const ranges = rule.ranges as Json[];
      const sheet = sheetById(ss, ranges[0]?.sheetId);
      const index = (r.index as number | undefined) ?? 0;
      const cond = (rule.booleanRule as Json | undefined)?.condition as
        | { type?: string; values?: Array<{ userEnteredValue?: string }> }
        | undefined;
      if (cond?.type === "CUSTOM_FORMULA")
        checkFormulaLocale(ss, cond.values?.[0]?.userEnteredValue ?? "");
      if (index > sheet.conditionalFormats.length)
        throw new ApiError(400, "addConditionalFormatRule index out of range");
      sheet.conditionalFormats.splice(index, 0, structuredClone(rule));
      return {};
    }
    case "deleteConditionalFormatRule": {
      const sheet = sheetById(ss, r.sheetId);
      const index = r.index as number;
      if (index < 0 || index >= sheet.conditionalFormats.length)
        throw new ApiError(
          400,
          "deleteConditionalFormatRule index out of range",
        );
      const [rule] = sheet.conditionalFormats.splice(index, 1);
      return { deleteConditionalFormatRule: { rule } };
    }
    case "setDataValidation": {
      const range = r.range as Json;
      const sheet = sheetById(ss, range.sheetId);
      const col = range.startColumnIndex as number;
      if (
        range.startRowIndex !== 1 ||
        range.endRowIndex !== undefined ||
        range.endColumnIndex !== col + 1
      )
        return unsupported(`setDataValidation range ${JSON.stringify(range)}`);
      const cond = (r.rule as Json | undefined)?.condition as Json | undefined;
      if (cond?.type === "ONE_OF_RANGE") {
        const ref = String(
          (cond.values as Json[] | undefined)?.[0]?.userEnteredValue ?? "",
        ).replace(/^=/, "");
        const { title } = parseRange(ref);
        if (!ss.sheets.some((x) => x.title === title))
          throw new ApiError(400, `Invalid data validation range: ${ref}`);
      }
      if (r.rule === undefined) Reflect.deleteProperty(sheet.validation, col);
      else sheet.validation[col] = stripFalse(r.rule) as object;
      return {};
    }
    default:
      return unsupported(`request ${kind}`);
  }
}

function getSpreadsheet(
  ss: FakeSpreadsheet,
  query: Record<string, string[]>,
): Json {
  for (const k of Object.keys(query))
    if (k !== "fields" && k !== "ranges") unsupported(`query ${k}`);
  const fields = query.fields?.[0];
  if (fields === undefined)
    return unsupported("GET spreadsheet without fields");
  const ranges = query.ranges ?? [];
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
function valuesGet(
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

function batchGet(ss: FakeSpreadsheet, query: Record<string, string[]>): Json {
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

export function createFakeSheetsApi(
  seed: TrackerTables,
  opts: FakeSheetsOptions = {},
): FakeSheetsApi {
  const store = new Map<string, FakeSpreadsheet>();
  let created = 0;
  const failures: number[] = [];
  const pathFailures: Array<{ suffix: string; status: number }> = [];
  const calls: FakeCall[] = [];

  const spreadsheetId = "fake-sheet-0";
  const main = newSheet(
    1001,
    opts.mainTitle ?? "Tracker",
    seed.main,
    opts.columnCount,
  );
  const seeded: FakeSpreadsheet = {
    spreadsheetId,
    title: opts.title ?? "Job tracker",
    locale: opts.locale ?? "en_US",
    sheets: [main],
  };
  if (seed.statuses !== undefined)
    seeded.sheets.push(newSheet(1002, "Statuses", seed.statuses));
  if (seed.settings !== undefined)
    seeded.sheets.push(newSheet(1003, "Settings", seed.settings));
  if (seed.categories !== undefined)
    seeded.sheets.push(newSheet(1004, "Categories", seed.categories));
  for (const f of [...(opts.userRules ?? []), ...(opts.ourRules ?? [])])
    main.conditionalFormats.push(cfRule(main.sheetId, f));
  if (opts.validation !== undefined) {
    const col = statusColumn(main);
    if (col < 0)
      throw new Error("fake Sheets API: no Status column to validate");
    main.validation[col] = stripFalse(opts.validation) as object;
  }
  store.set(spreadsheetId, seeded);

  const canEditById = new Map<string, boolean>();
  const get = (id = spreadsheetId): FakeSpreadsheet => {
    const ss = store.get(id);
    if (!ss) throw new Error(`fake Sheets API: no spreadsheet ${id}`);
    return ss;
  };
  const existing = (id: string): FakeSpreadsheet => {
    const ss = store.get(decodeURIComponent(id));
    if (!ss) throw new ApiError(404, "Requested entity was not found.");
    return ss;
  };

  function create(body: Json): Json {
    const id = `fake-sheet-${++created}`;
    const props = body.properties as Json | undefined;
    const sheets = ((body.sheets as Json[] | undefined) ?? []).map((s, i) => {
      const p = s.properties as Json;
      const data = (s.data as Json[] | undefined)?.[0];
      if (data && (data.startRow !== 0 || data.startColumn !== 0))
        unsupported("create data not at A1");
      const rows = ((data?.rowData as Json[] | undefined) ?? []).map((r) =>
        ((r.values as Json[] | undefined) ?? []).map(cellFromData),
      );
      const sheet = newSheet(
        (p.sheetId as number | undefined) ?? i,
        String(p.title),
        rows,
      );
      ((data?.rowData as Json[] | undefined) ?? []).forEach((r, ri) =>
        ((r.values as Json[] | undefined) ?? []).forEach((v, ci) =>
          setFill(
            sheet,
            ri,
            ci,
            rgbToHex(
              (v.userEnteredFormat as Json | undefined)?.backgroundColor as
                Json | undefined,
            ),
          ),
        ),
      );
      const firstRow = (data?.rowData as Json[] | undefined)?.[0];
      ((firstRow?.values as Json[] | undefined) ?? []).forEach((v, ci) => {
        sheet.header[ci] = headerCellOf(
          v.userEnteredFormat as Json | undefined,
        );
      });
      sheet.frozenRows =
        ((p.gridProperties as Json | undefined)?.frozenRowCount as
          number | undefined) ?? 0;
      const basicFilter = s.basicFilter as Json | undefined;
      if (basicFilter !== undefined) {
        const range = basicFilter.range as Json;
        if ((range.sheetId ?? 0) !== sheet.sheetId)
          throw new ApiError(
            400,
            `No grid with id: ${String(range.sheetId ?? 0)}`,
          );
        sheet.basicFilter = range;
      }
      return sheet;
    });
    const ss: FakeSpreadsheet = {
      spreadsheetId: id,
      title: String(props?.title ?? "Untitled spreadsheet"),
      locale: String(props?.locale ?? "en_US"),
      sheets,
    };
    store.set(id, ss);
    return {
      spreadsheetId: id,
      properties: { title: ss.title },
      sheets: sheets.map((s, index) => ({
        properties: {
          sheetId: s.sheetId,
          title: s.title,
          index,
          gridProperties: { rowCount: s.rowCount, columnCount: s.columnCount },
        },
      })),
    };
  }

  function route(
    method: string,
    path: string,
    query: Record<string, string[]>,
    body: unknown,
  ): Json {
    let m: RegExpExecArray | null;
    if (method === "POST" && path === "spreadsheets")
      return create(body as Json);
    if (method === "GET" && (m = /^spreadsheets\/([^/:]+)$/.exec(path)))
      return getSpreadsheet(existing(m[1] as string), query);
    if (
      method === "GET" &&
      (m = /^spreadsheets\/([^/:]+)\/values:batchGet$/.exec(path))
    )
      return batchGet(existing(m[1] as string), query);
    if (
      method === "GET" &&
      (m = /^spreadsheets\/([^/:]+)\/values\/(.+)$/.exec(path))
    )
      return valuesGet(
        existing(m[1] as string),
        decodeURIComponent(m[2] as string),
        query,
      );
    if (
      method === "POST" &&
      (m = /^spreadsheets\/([^/:]+):batchUpdate$/.exec(path))
    ) {
      const ss = existing(m[1] as string);
      const draft = structuredClone(ss);
      const requests = ((body as Json).requests as Json[] | undefined) ?? [];
      const replies = requests.map((req) => applyRequest(draft, req));
      store.set(ss.spreadsheetId, draft); // atomic: committed only when every request applied
      return { spreadsheetId: ss.spreadsheetId, replies };
    }
    return unsupported(`${method} ${path}`);
  }

  const respond = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const apiError = (status: number, message: string): Response =>
    respond(status, { error: { code: status, message, status: "ERROR" } });

  /** The injected failure for `path`, if any: a queued `failNext`, else a `failOn` suffix match. */
  const injected = (path: string): Response | undefined => {
    const queued = failures.shift();
    if (queued !== undefined) return apiError(queued, `fake error ${queued}`);
    const pf = pathFailures.findIndex((f) => path.endsWith(f.suffix));
    if (pf >= 0) {
      const f = must(pathFailures.splice(pf, 1)[0]);
      return apiError(f.status, `fake error ${f.status}`);
    }
    return undefined;
  };

  const fetchFn = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const driveMatch =
      url.origin === "https://www.googleapis.com" &&
      (init?.method ?? "GET") === "GET"
        ? /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname)
        : null;
    if (driveMatch !== null) {
      const fileId = decodeURIComponent(driveMatch[1] ?? "");
      const drivePath = `drive/v3/files/${fileId}`;
      calls.push({
        method: "GET",
        path: drivePath,
        query: { fields: url.searchParams.getAll("fields") },
      });
      const failure = injected(drivePath);
      if (failure !== undefined) return failure;
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      if (!/^Bearer \S+$/.test(auth)) return apiError(401, "Missing token");
      if (url.searchParams.get("fields") !== "capabilities/canEdit")
        unsupported(`Drive fields ${url.searchParams.get("fields") ?? ""}`);
      if (!store.has(fileId)) return apiError(404, "File not found: " + fileId);
      return respond(200, {
        capabilities: { canEdit: canEditById.get(fileId) ?? true },
      });
    }
    if (
      url.origin !== "https://sheets.googleapis.com" ||
      !url.pathname.startsWith("/v4/")
    )
      unsupported(`URL ${url.href}`);
    const method = init?.method ?? "GET";
    const path = url.pathname.slice("/v4/".length);
    const query: Record<string, string[]> = {};
    for (const k of new Set(url.searchParams.keys()))
      query[k] = url.searchParams.getAll(k);
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    calls.push(
      body === undefined
        ? { method, path, query }
        : { method, path, query, body },
    );

    const failure = injected(path);
    if (failure !== undefined) return failure;
    const auth = new Headers(init?.headers).get("Authorization") ?? "";
    if (!/^Bearer \S+$/.test(auth)) return apiError(401, "Missing token");
    try {
      return respond(200, route(method, path, query, body));
    } catch (e) {
      if (e instanceof ApiError) return apiError(e.status, e.message);
      throw e;
    }
  };

  return {
    spreadsheetId,
    fetch: fetchFn as typeof fetch,
    calls,
    setCanEdit(id, canEdit) {
      canEditById.set(id, canEdit);
    },
    tables(id) {
      const ss = get(id);
      const m = mainOf(ss);
      const tab = (t: string) =>
        ss.sheets.find((s) => s.title === t && s !== m);
      const out: TrackerTables = { main: structuredClone(m.values) };
      const st = tab("Statuses");
      const se = tab("Settings");
      if (st) out.statuses = structuredClone(st.values);
      if (se) out.settings = structuredClone(se.values);
      const ca = tab("Categories");
      if (ca) out.categories = structuredClone(ca.values);
      return out;
    },
    fills(title, col0, id) {
      const s = get(id).sheets.find((x) => x.title === title);
      if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
      const rows = Math.max(s.values.length, s.fills.length);
      return Array.from(
        { length: Math.max(0, rows - 1) },
        (_, i) => s.fills[i + 1]?.[col0] ?? null,
      );
    },
    setFill(title, row0, col0, hex, id) {
      const s = get(id).sheets.find((x) => x.title === title);
      if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
      setFill(s, row0, col0, hex ?? undefined);
    },
    rules(id) {
      return mainOf(get(id)).conditionalFormats.map((r) => {
        const cond = (r.booleanRule as Json | undefined)?.condition as
          { values?: Array<{ userEnteredValue?: string }> } | undefined;
        return {
          formula: cond?.values?.[0]?.userEnteredValue ?? "",
          ranges: structuredClone((r.ranges as Json[] | undefined) ?? []),
        };
      });
    },
    validation(id) {
      const m = mainOf(get(id));
      const col = statusColumn(m);
      const rule = col < 0 ? undefined : m.validation[col];
      return rule ? structuredClone(rule) : null;
    },
    setValidationAt(title, col0, rule, id) {
      const s = get(id).sheets.find((x) => x.title === title);
      if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
      s.validation[col0] = stripFalse(rule) as object;
    },
    validationAt(title, col0, id) {
      const s = get(id).sheets.find((x) => x.title === title);
      if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
      const rule = s.validation[col0];
      return rule ? structuredClone(rule) : null;
    },
    headerStyle(title, id) {
      const s = get(id).sheets.find((x) => x.title === title);
      if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
      return { frozenRows: s.frozenRows, cells: structuredClone(s.header) };
    },
    basicFilter(id) {
      const m = mainOf(get(id));
      return m.basicFilter ? structuredClone(m.basicFilter) : null;
    },
    failNext(status) {
      failures.push(status);
    },
    failOn(suffix, status) {
      pathFailures.push({ suffix, status });
    },
    sheetTitles(id) {
      return get(id).sheets.map((s) => s.title);
    },
    numberFormat(row0, col0, id) {
      return mainOf(get(id)).formats[row0]?.[col0];
    },
    deleteSheet(title, id) {
      const ss = get(id);
      ss.sheets = ss.sheets.filter((s) => s.title !== title);
    },
    recreateSheet(title, id) {
      const ss = get(id);
      const i = ss.sheets.findIndex((s) => s.title === title);
      const old = ss.sheets[i];
      if (!old) throw new Error(`fake Sheets API: no sheet ${title}`);
      const sheetId = Math.max(...ss.sheets.map((s) => s.sheetId)) + 1;
      const copy = structuredClone(old);
      copy.sheetId = sheetId;
      for (const rule of copy.conditionalFormats)
        for (const range of (rule.ranges as Json[] | undefined) ?? [])
          range.sheetId = sheetId;
      ss.sheets[i] = copy;
    },
    setNumberFormat(row0, col0, format, id) {
      const sheet = mainOf(get(id));
      while (sheet.formats.length <= row0) sheet.formats.push([]);
      (sheet.formats[row0] as Array<object | undefined>)[col0] = format;
    },
    setFormula(row0, col0, formula, id) {
      mainOf(get(id)).formulas[`${row0}:${col0}`] = formula;
    },
    setShown(row0, col0, shown, id) {
      mainOf(get(id)).shown[`${row0}:${col0}`] = shown;
    },
    sheetId(title, id) {
      const s = get(id).sheets.find((x) => x.title === title);
      if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
      return s.sheetId;
    },
  };
}
