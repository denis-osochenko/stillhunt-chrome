import type { Cell, TrackerTables } from "@/tracker/parse";
import { must } from "../../helpers/must";
import { applyRequest } from "./apply-request";
import type {
  FakeSheet,
  FakeSheetsOptions,
  FakeSpreadsheet,
  Json,
} from "./model";
import {
  ApiError,
  batchGet,
  cellFromData,
  cfRule,
  getSpreadsheet,
  headerCellOf,
  mainOf,
  newSheet,
  rgbToHex,
  setFill,
  statusColumn,
  stripFalse,
  unsupported,
  valuesGet,
} from "./model";

export interface FakeCall {
  method: string;
  path: string;
  query: Record<string, string[]>;
  body?: unknown;
}

/** One tab as a user sees and edits it by hand; rows and columns are zero-based. */
export interface FakeTab {
  /** Replaces every value; notes, fills and formulas stay where they are. */
  setValues(values: Cell[][]): void;
  /** Marks a cell as a formula; its stored value stays the computed one. */
  setFormula(row0: number, col0: number, formula: string): void;
  setShown(row0: number, col0: number, shown: string): void;
  setNote(row0: number, col0: number, note: string): void;
  setNumberFormat(row0: number, col0: number, format: object): void;
  /** Resizes the grid; the values must fit. */
  setGrid(rowCount: number, columnCount: number): void;
  setFrozenRows(n: number): void;
  rename(title: string): void;
  formula(row0: number, col0: number): string | undefined;
  note(row0: number, col0: number): string | undefined;
  fill(row0: number, col0: number): string | undefined;
  numberFormat(row0: number, col0: number): object | undefined;
  rowCount(): number;
  columnCount(): number;
}

export interface FakeSheetsApi {
  spreadsheetId: string;
  fetch: typeof fetch;
  /** Stored values (raw, cleared cells are null) of the main, Statuses, Settings, Categories and My details tabs; missing tabs are absent. */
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
  /** Adds a tab at the end, as a user would. */
  addSheet(title: string, values: Cell[][], id?: string): void;
  /** The named tab, for edits and checks by hand. */
  tab(title: string, id?: string): FakeTab;
  /** Marks a main-sheet cell as a formula (zero-based); its stored value stays the computed one. */
  setFormula(row0: number, col0: number, formula: string, id?: string): void;
  /** Sets the text a main-sheet cell shows in the FORMATTED_VALUE render (zero-based); its stored value stays raw. */
  setShown(row0: number, col0: number, shown: string, id?: string): void;
  calls: FakeCall[];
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
  if (seed.details !== undefined)
    seeded.sheets.push(newSheet(1005, "My details", seed.details));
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

  const markFormula = (
    s: FakeSheet,
    row0: number,
    col0: number,
    formula: string,
  ): void => {
    s.formulas[`${row0}:${col0}`] = formula;
    s.results[formula] = s.values[row0]?.[col0] ?? "";
  };
  const setFormat = (
    s: FakeSheet,
    row0: number,
    col0: number,
    format: object,
  ): void => {
    while (s.formats.length <= row0) s.formats.push([]);
    (s.formats[row0] as Array<object | undefined>)[col0] = format;
  };
  const byTitle = (title: string, id?: string): FakeSheet => {
    const s = get(id).sheets.find((x) => x.title === title);
    if (!s) throw new Error(`fake Sheets API: no sheet ${title}`);
    return s;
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
      const de = tab("My details");
      if (de) out.details = structuredClone(de.values);
      return out;
    },
    fills(title, col0, id) {
      const s = byTitle(title, id);
      const rows = Math.max(s.values.length, s.fills.length);
      return Array.from(
        { length: Math.max(0, rows - 1) },
        (_, i) => s.fills[i + 1]?.[col0] ?? null,
      );
    },
    setFill(title, row0, col0, hex, id) {
      const s = byTitle(title, id);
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
      const s = byTitle(title, id);
      s.validation[col0] = stripFalse(rule) as object;
    },
    validationAt(title, col0, id) {
      const s = byTitle(title, id);
      const rule = s.validation[col0];
      return rule ? structuredClone(rule) : null;
    },
    headerStyle(title, id) {
      const s = byTitle(title, id);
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
      setFormat(mainOf(get(id)), row0, col0, format);
    },
    setFormula(row0, col0, formula, id) {
      markFormula(mainOf(get(id)), row0, col0, formula);
    },
    setShown(row0, col0, shown, id) {
      mainOf(get(id)).shown[`${row0}:${col0}`] = shown;
    },
    sheetId(title, id) {
      const s = byTitle(title, id);
      return s.sheetId;
    },
    addSheet(title, values, id) {
      const { sheets } = get(id);
      const sheetId = Math.max(...sheets.map((s) => s.sheetId)) + 1;
      sheets.push(newSheet(sheetId, title, values));
    },
    // Looked up per call: a batchUpdate replaces the stored sheets.
    tab(title, id) {
      const at = (): FakeSheet => byTitle(title, id);
      return {
        setValues: (values) => {
          at().values = structuredClone(values);
        },
        setFormula: (r, c, formula) => markFormula(at(), r, c, formula),
        setShown: (r, c, shown) => {
          at().shown[`${r}:${c}`] = shown;
        },
        setNote: (r, c, note) => {
          at().notes[`${r}:${c}`] = note;
        },
        setNumberFormat: (r, c, format) => setFormat(at(), r, c, format),
        setGrid: (rowCount, columnCount) => {
          Object.assign(at(), { rowCount, columnCount });
        },
        setFrozenRows: (n) => {
          at().frozenRows = n;
        },
        rename: (to) => {
          at().title = to;
        },
        formula: (r, c) => at().formulas[`${r}:${c}`],
        note: (r, c) => at().notes[`${r}:${c}`],
        fill: (r, c) => at().fills[r]?.[c],
        numberFormat: (r, c) => at().formats[r]?.[c],
        rowCount: () => at().rowCount,
        columnCount: () => at().columnCount,
      };
    },
  };
}
