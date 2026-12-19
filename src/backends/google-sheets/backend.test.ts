// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSheetsApi } from "../../../test/fakes/fake-sheets-api";
import { must } from "../../../test/helpers/must";
import {
  categoriesNamesTable,
  normalizeHex,
  SEED_CATEGORIES,
} from "../../tracker/categories";
import type { CategoryDef } from "../../tracker/types";
import { formattingVersion, ruleSpecs } from "../../tracker/colors";
import { STANDARD_COLUMNS } from "../../tracker/columns";
import { isOurFormula } from "../../tracker/formulas";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import type { TrackerTables } from "../../tracker/parse";
import { settingsTable, statusesTable } from "../../tracker/tabs";
import type { StatusMode } from "../../tracker/types";
import {
  normTable,
  runBackendContract,
  settingAt,
} from "../../../test/contracts/backend";
import { TrackerError } from "../../errors";
import {
  createSheetsTracker,
  DRIVE_FILES,
  moveToFolder,
  SheetsBackend,
} from "./backend";
import { FORMAT_FIELDS } from "./api-types";
import { SheetsClient } from "./client";
import {
  pickMainSheet,
  quoteTitle,
  rangeTitle,
  tablesFromBatchGet,
} from "./mapping";
import {
  CATEGORY_VALIDATION_RANGE,
  STATUS_VALIDATION_RANGE,
  statusValidationRequest,
} from "./requests";

const TODAY = "2026-11-19";

function clientFor(fetchFn: typeof fetch, tokens: string[] = ["tok"]) {
  let i = 0;
  const token = vi.fn<(interactive: false) => Promise<string>>(async () =>
    must(tokens[Math.min(i++, tokens.length - 1)]),
  );
  const dropToken = vi.fn<(t: string) => Promise<void>>(async () => {});
  const client = new SheetsClient({ token, dropToken, fetch: fetchFn });
  return { client, token, dropToken };
}

runBackendContract("google-sheets", async (seed) => {
  const api = createFakeSheetsApi(seed.tables, {
    ...(seed.userRules ? { userRules: seed.userRules } : {}),
    ...(seed.ourRules ? { ourRules: seed.ourRules } : {}),
  });
  // Colours live in the fills: paint them from the seed's colour text.
  seed.tables.categories?.forEach((row, i) => {
    const hex = i > 0 ? normalizeHex(String(row[1] ?? "")) : null;
    if (hex !== null) api.setFill("Categories", i, 1, hex);
  });
  for (const key of seed.formulas ?? []) {
    const [r, c] = key.split(":").map(Number);
    api.setFormula(r as number, c as number, "=A1&B1");
  }
  const { client } = clientFor(api.fetch);
  // Formatting on load is tested below; sorting on load is part of the contract.
  const backend = new SheetsBackend(client, api.spreadsheetId, {
    today: () => seed.today,
    formatOnLoad: false,
    sortOnLoad: true,
  });
  return {
    backend,
    // Colour text is never stored: show each fill as the hex a text backend would hold.
    read: async () => {
      const t = api.tables();
      if (t.categories === undefined) return t;
      const fills = api.fills("Categories", 1);
      return {
        ...t,
        categories: t.categories.map((row, i) =>
          i === 0 ? row : [row[0] ?? "", fills[i - 1] ?? "", row[2] ?? ""],
        ),
      };
    },
    readRules: async () => {
      const formulas = api.rules().map((r) => r.formula);
      return {
        ours: formulas.filter(isOurFormula).length,
        user: formulas.filter((f) => !isOurFormula(f)),
      };
    },
  };
});

const HEADER = [...STANDARD_COLUMNS];
const STATUS_COL = STANDARD_COLUMNS.indexOf("Status");

function seedTables(mode: StatusMode = "single"): TrackerTables {
  return {
    main: [
      HEADER,
      // Sorted: Saved before Applied.
      ["Globex", "Designer", "", "Saved", "", 46083, "", ""],
      ["Acme", "Engineer", "", "Applied", 46082, 46082, "", ""],
    ],
    statuses: statusesTable([...SEED_LABELS]),
    settings: settingsTable({ statusMode: mode }),
  };
}

function setup(
  tables: TrackerTables = seedTables(),
  opts: Parameters<typeof createFakeSheetsApi>[1] = {},
  backendOpts: { formatOnLoad?: boolean; sortOnLoad?: boolean } = {
    formatOnLoad: false,
  },
) {
  const api = createFakeSheetsApi(tables, opts);
  const c = clientFor(api.fetch);
  const backend = new SheetsBackend(c.client, api.spreadsheetId, {
    today: () => TODAY,
    ...backendOpts,
  });
  return { api, backend, ...c };
}

const colorOf = (cs: CategoryDef[], name: string): string | null | undefined =>
  cs.find((c) => c.name === name)?.color;

const D2_RULE = {
  condition: {
    type: "ONE_OF_RANGE",
    values: [{ userEnteredValue: STATUS_VALIDATION_RANGE }],
  },
  showCustomUi: true,
};

const CATEGORY_RULE = {
  condition: {
    type: "ONE_OF_RANGE",
    values: [{ userEnteredValue: CATEGORY_VALIDATION_RANGE }],
  },
  showCustomUi: true,
};

const GREY = "#F1F3F4";
const FILLS = ["#B6D7A8", "#FFF2CC", null, "#D9EAD3", "#E8EAED"];
const styledHeader = (n: number) => ({
  frozenRows: 1,
  cells: Array.from({ length: n }, () => ({
    bold: true,
    fill: GREY,
    border: "SOLID",
  })),
});

async function rejection(p: Promise<unknown>): Promise<TrackerError> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(TrackerError);
  return e as TrackerError;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SheetsClient", () => {
  it("sends the token, repeats array query keys and parses JSON", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }),
    );
    const { client } = clientFor(fetchFn);
    const res = await client.get<{ ok: number }>(
      "spreadsheets/x/values:batchGet",
      {
        ranges: ["'A'", "'B b'"],
        valueRenderOption: "UNFORMATTED_VALUE",
      },
    );
    expect(res).toEqual({ ok: 1 });
    const [url, init] = must(fetchFn.mock.calls[0]);
    const u = new URL(String(url));
    expect(u.origin + u.pathname).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/x/values:batchGet",
    );
    expect(u.searchParams.getAll("ranges")).toEqual(["'A'", "'B b'"]);
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("posts a JSON body", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 200 }),
    );
    const { client } = clientFor(fetchFn);
    await client.post("spreadsheets", { a: 1 });
    const init = must(fetchFn.mock.calls[0]?.[1]);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ a: 1 });
    expect(new Headers(init.headers).get("Content-Type")).toBe(
      "application/json",
    );
  });

  it("patch: 401 then 200 drops the token and retries", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const { client, dropToken } = clientFor(fetchFn, ["old", "new"]);
    await client.patch("https://www.googleapis.com/drive/v3/files/x", {}, {});
    expect(dropToken).toHaveBeenCalledTimes(1);
    expect(dropToken).toHaveBeenCalledWith("old");
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(
      new Headers(fetchFn.mock.calls[1]?.[1]?.headers).get("Authorization"),
    ).toBe("Bearer new");
  });

  it("moveToFolder PATCHes the Drive file with addParents/removeParents", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 200 }),
    );
    const { client } = clientFor(fetchFn);
    await moveToFolder(client, "id1", "f1");
    const [url, init] = must(fetchFn.mock.calls[0]);
    expect(DRIVE_FILES).toBe("https://www.googleapis.com/drive/v3/files/");
    expect(String(url)).toBe(
      "https://www.googleapis.com/drive/v3/files/id1?addParents=f1&removeParents=root&fields=id",
    );
    expect(init?.method).toBe("PATCH");
  });

  it("401 twice: AuthExpired", async () => {
    const api = createFakeSheetsApi(seedTables());
    const { client } = clientFor(api.fetch);
    api.failNext(401);
    api.failNext(401);
    const err = await rejection(
      client.get(`spreadsheets/${api.spreadsheetId}`),
    );
    expect(err.code).toBe("AuthExpired");
  });

  it("a failing token provider passes its TrackerError through", async () => {
    const api = createFakeSheetsApi(seedTables());
    const client = new SheetsClient({
      token: async () => {
        throw new TrackerError("AuthExpired", "Not signed in to Google");
      },
      dropToken: async () => {},
      fetch: api.fetch,
    });
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("AuthExpired");
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [404, "NotFound"],
    [403, "Forbidden"],
  ] as const)("HTTP %i maps to %s", async (status, code) => {
    const api = createFakeSheetsApi(seedTables());
    const { client } = clientFor(api.fetch);
    api.failNext(status);
    const err = await rejection(
      client.get(`spreadsheets/${api.spreadsheetId}`),
    );
    expect(err.code).toBe(code);
  });

  it("fetch rejecting with TypeError: Offline", async () => {
    const { client } = clientFor((async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("Offline");
  });

  it("navigator.onLine === false: Offline without a request", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const fetchFn = vi.fn();
    const { client } = clientFor(fetchFn as unknown as typeof fetch);
    const err = await rejection(client.post("spreadsheets", {}));
    expect(err.code).toBe("Offline");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("any other fetch failure: Unknown with its message", async () => {
    const { client } = clientFor((async () => {
      throw new Error("boom");
    }) as typeof fetch);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("Unknown");
    expect(err.message).toContain("boom");
  });
});

describe("mapping", () => {
  const sheet = (sheetId: number, title: string) => ({
    properties: { sheetId, title },
  });

  it("pickMainSheet prefers Tracker, else the first sheet", () => {
    expect(
      pickMainSheet([
        sheet(1, "Data"),
        sheet(2, "Tracker"),
        sheet(3, "Settings"),
      ])?.properties.sheetId,
    ).toBe(2);
    expect(
      pickMainSheet([sheet(5, "Jobs"), sheet(6, "Statuses")])?.properties
        .sheetId,
    ).toBe(5);
    expect(pickMainSheet([])).toBeUndefined();
  });

  it("tablesFromBatchGet maps quoted ranges, missing values and omitted tabs", () => {
    expect(
      tablesFromBatchGet({
        valueRanges: [
          {
            range: "'My Jobs'!A1:Z1000",
            values: [
              ["Company", "Title"],
              ["A", 1],
            ],
          },
          { range: "Settings!A1:Z1000" },
        ],
      }),
    ).toEqual({
      main: [
        ["Company", "Title"],
        ["A", 1],
      ],
      settings: [],
    });
    expect(
      tablesFromBatchGet({
        valueRanges: [
          { range: "Tracker!A1:B2", values: [["Company"]] },
          { range: "'Statuses'!A1:C3", values: [["Label"]] },
        ],
      }),
    ).toEqual({ main: [["Company"]], statuses: [["Label"]] });
    expect(tablesFromBatchGet({})).toEqual({ main: [] });
  });
});

describe("A1 sheet titles", () => {
  it("quoteTitle and rangeTitle handle an apostrophe and '!'", () => {
    expect(quoteTitle("Bob's Jobs!")).toBe("'Bob''s Jobs!'");
    expect(rangeTitle("'Bob''s Jobs!'")).toBe("Bob's Jobs!");
    expect(rangeTitle("'Bob''s Jobs!'!A1:Z9")).toBe("Bob's Jobs!");
    expect(rangeTitle("'a!b'!C3")).toBe("a!b");
    expect(rangeTitle(quoteTitle("x''!y'"))).toBe("x''!y'");
    expect(rangeTitle("Tracker")).toBe("Tracker");
    expect(rangeTitle("Tracker!A1:B2")).toBe("Tracker");
  });

  it('works end to end with a main tab named "Bob\'s Jobs!"', async () => {
    const { api, backend } = setup(
      seedTables(),
      { mainTitle: "Bob's Jobs!" },
      {},
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rows } = await backend.load(); // formats on load: D3 reads 'Bob''s Jobs!'!E2
    expect(rows).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
    expect(api.validation()).toEqual(D2_RULE);
    expect(api.rules().filter((r) => isOurFormula(r.formula))).toHaveLength(4);
    await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Saved",
    });
    expect(api.tables().main[1]?.[0]).toBe("Umbrella");
    expect(api.sheetTitles()[0]).toBe("Bob's Jobs!");
  });
});

describe("SheetsBackend load", () => {
  it("caches metadata per instance and reads all tabs in one batchGet", async () => {
    const { api, backend } = setup();
    await backend.load();
    await backend.load();
    const meta = api.calls.filter(
      (c) =>
        c.method === "GET" && c.path === `spreadsheets/${api.spreadsheetId}`,
    );
    expect(meta).toHaveLength(1);
    expect(must(meta[0]).query.fields).toEqual([
      "properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))",
    ]);
    const gets = api.calls.filter((c) => c.path.endsWith("values:batchGet"));
    expect(gets).toHaveLength(2);
    expect(must(gets[0]).query).toMatchObject({
      ranges: ["'Tracker'", "'Statuses'", "'Settings'"],
      valueRenderOption: ["UNFORMATTED_VALUE"],
      dateTimeRenderOption: ["SERIAL_NUMBER"],
    });
  });

  it("omits missing tabs from the batchGet and reads serial dates", async () => {
    const { api, backend } = setup({ main: seedTables().main });
    const { rows, schema } = await backend.load();
    expect(rows[1]).toMatchObject({
      company: "Acme",
      addedOn: "2026-03-01",
      updatedOn: "2026-03-01",
    });
    expect(schema.statusMode).toBe("single");
    const get = api.calls.find((c) => c.path.endsWith("values:batchGet"));
    expect(must(get).query.ranges).toEqual(["'Tracker'"]);
  });

  it("refreshes stale metadata once when a cached tab was deleted", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.deleteSheet("Settings");
    const { schema } = await backend.load();
    expect(schema.statusMode).toBe("single");
  });

  it("fails with NotFound when the spreadsheet is gone", async () => {
    const api = createFakeSheetsApi(seedTables());
    const { client } = clientFor(api.fetch);
    const backend = new SheetsBackend(client, "missing-id");
    expect((await rejection(backend.load())).code).toBe("NotFound");
  });

  it("formats on load when the stored Formatting version differs", async () => {
    const { api, backend } = setup(seedTables(), {}, {});
    const { schema } = await backend.load();
    expect(api.rules()).toHaveLength(
      ruleSpecs(schema.labels, schema.categories).length,
    );
    expect(settingAt(api.tables(), "Formatting version")).toBe(
      formattingVersion(
        schema.labels,
        STATUS_COL,
        schema.categories,
        HEADER.length,
      ),
    );
    const writes = api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
    expect(writes).toHaveLength(1);
    await backend.load();
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(1);
  });

  // Regression: a uk_UA sheet rejected every rule because formulas used ',' (Google wants ';').
  it("formats a sheet whose locale uses ';' between formula arguments", async () => {
    const { api, backend } = setup(seedTables(), { locale: "uk_UA" }, {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { schema } = await backend.load();
    expect(warn).not.toHaveBeenCalled();
    const count = ruleSpecs(schema.labels, schema.categories).length;
    expect(api.rules()).toHaveLength(count);
    expect(settingAt(api.tables(), "Formatting version")).toBe(
      formattingVersion(
        schema.labels,
        STATUS_COL,
        schema.categories,
        HEADER.length,
      ),
    );
    // Re-formatting recognizes the stored ';' rules as ours and replaces them.
    await backend.ensureFormatting();
    const formulas = api.rules().map((r) => r.formula);
    expect(formulas).toHaveLength(count);
    expect(formulas.every(isOurFormula)).toBe(true);
  });
});

describe("SheetsBackend writes", () => {
  it("setStatus re-reads and writes with one batchUpdate; dates as serials", async () => {
    const { api, backend } = setup({
      ...seedTables(),
      categories: categoriesNamesTable(),
    });
    await backend.load();
    const before = api.calls.length;
    await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Applied",
      ["Saved"],
    );
    const calls = api.calls.slice(before);
    expect(calls.map((c) => c.path.split("/").pop())).toEqual([
      "values:batchGet",
      api.spreadsheetId, // the Categories fills
      `${api.spreadsheetId}:batchUpdate`,
    ]);
    const row = must(api.tables().main[1]); // newest in Applied: stays at the top of it
    expect(row[STATUS_COL]).toBe("Applied");
    expect(row[HEADER.indexOf("Added on")]).toBe(""); // never touched
    expect(row[HEADER.indexOf("Updated on")]).toBe(46345);
  });

  it("an unchanged status sends no batchUpdate", async () => {
    const { api, backend } = setup();
    await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 3 },
      "Saved",
      ["Saved"],
    );
    expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(false);
  });

  it("updateCells refuses a change to a date column (board HLD §8.3)", async () => {
    const { api, backend } = setup();
    const err = await rejection(
      backend.updateCells(
        { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
        { "Added on": "" },
        {},
      ),
    );
    expect(err.code).toBe("SchemaInvalid");
    expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(false);
  });

  it("ensureSchema grows a narrow grid and adds missing tabs", async () => {
    const { api, backend } = setup(
      {
        main: [
          ["Company", "Title", "Status"],
          ["A", "B", "Saved"],
        ],
      },
      { columnCount: 3 },
    );
    await backend.ensureSchema();
    const fillWrites = api.calls
      .filter((c) => c.method === "POST" && c.path.endsWith(":batchUpdate"))
      .flatMap((c) => (c.body as { requests: object[] }).requests)
      .filter((r) => {
        const u = (
          r as {
            updateCells?: {
              fields?: string;
              start?: { rowIndex: number; columnIndex: number };
            };
          }
        ).updateCells;
        return (
          u?.fields === "userEnteredFormat.backgroundColor" &&
          u.start?.rowIndex === 1 &&
          u.start.columnIndex === 1
        );
      });
    expect(fillWrites).toHaveLength(1);
    const t = api.tables();
    expect(t.main[0]).toEqual([
      "Company",
      "Title",
      "Status",
      "Link",
      "Added on",
      "Updated on",
      "Salary",
      "Notes",
    ]);
    expect(api.sheetTitles()).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    expect(t.statuses?.[0]).toEqual(["Label", "Category"]);
    expect(normTable(t.categories)).toEqual(normTable(categoriesNamesTable()));
    expect(api.fills("Categories", 1)).toEqual(FILLS);
    expect(settingAt(t, "Status mode")).toBe("Single");
    // The added tabs are visible to the next load on the same instance.
    expect((await backend.load()).schema.columns.Notes).toBe(7);
  });
});

describe("SheetsBackend formatting", () => {
  it("reads conditional formats and the Status validation with field masks", async () => {
    const { api, backend } = setup();
    await backend.ensureFormatting();
    const gets = api.calls.filter(
      (c) =>
        c.method === "GET" && c.path === `spreadsheets/${api.spreadsheetId}`,
    );
    expect(gets.map((c) => c.query.fields?.[0])).toContain(
      "properties(locale),sheets(properties(sheetId,title),conditionalFormats)",
    );
    const v = gets.find((c) => c.query.ranges !== undefined);
    expect(v?.query.ranges).toEqual(["'Tracker'!D2"]);
  });

  it("no request sits between the rules read and the batch update", async () => {
    const { api, backend } = setup(seedTables("single"));
    await backend.ensureFormatting();
    const calls = api.calls;
    const batch = calls.findIndex((c) => c.path.endsWith(":batchUpdate"));
    expect(batch).toBeGreaterThan(0);
    const prev = calls[batch - 1];
    expect(prev?.method).toBe("GET");
    expect(prev?.query.fields?.[0]).toBe(FORMAT_FIELDS);
  });

  it("a side-tab row is written cell by cell: a formula in an untouched Settings cell survives a Status mode change", async () => {
    const tables = seedTables("single");
    const modeRow = (tables.settings ?? []).find((r) => r[0] === "Status mode");
    modeRow?.push("=SUM(1,2)");
    const { api, backend } = setup(tables);
    const before = api.calls.length;
    await backend.setStatusMode("history");
    const writes = api.calls
      .slice(before)
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap(
        (c) =>
          (
            c.body as {
              requests: Array<{
                updateCells?: {
                  start: { sheetId: number; columnIndex: number };
                  rows: Array<{ values: unknown[] }>;
                };
              }>;
            }
          ).requests,
      )
      .flatMap((r) => (r.updateCells ? [r.updateCells] : []))
      .filter((u) => u.start.sheetId === api.sheetId("Settings"));
    expect(writes).toHaveLength(1);
    expect(must(writes[0]).start.columnIndex).toBe(1);
    expect(must(writes[0]).rows).toHaveLength(1);
    expect(must(must(writes[0]).rows[0]).values).toHaveLength(1);
    const row = api.tables().settings?.find((r) => r[0] === "Status mode");
    expect(row?.slice(0, 3)).toEqual(["Status mode", "History", "=SUM(1,2)"]);
  });

  it("history mode: no Status validation; single adds exactly D2; history removes it", async () => {
    const { api, backend } = setup(seedTables("history"));
    await backend.ensureFormatting();
    expect(api.validation()).toBeNull();
    await backend.setStatusMode("single");
    expect(api.validation()).toEqual(D2_RULE);
    expect(settingAt(api.tables(), "Status mode")).toBe("Single");
    await backend.setStatusMode("history");
    expect(api.validation()).toBeNull();
    expect(settingAt(api.tables(), "Status mode")).toBe("History");
  });

  it("a user-changed validation (strict: true) survives both switches and ensureFormatting", async () => {
    const userRule = { ...D2_RULE, strict: true };
    const { api, backend } = setup(seedTables("single"), {
      validation: userRule,
    });
    await backend.ensureFormatting();
    expect(api.validation()).toEqual(userRule);
    await backend.setStatusMode("history");
    expect(api.validation()).toEqual(userRule);
    await backend.setStatusMode("single");
    expect(api.validation()).toEqual(userRule);
  });
});

describe("drifted dropdown ranges are rewritten on format", () => {
  // Sheets shifts `$A$2` to `$A$3` when a source row is moved above row 2.
  const drifted = (rule: typeof D2_RULE, range: string) => ({
    ...rule,
    condition: { ...rule.condition, values: [{ userEnteredValue: range }] },
  });
  const withCategories = (mode: StatusMode = "single"): TrackerTables => ({
    ...seedTables(mode),
    categories: categoriesNamesTable(),
  });

  it("the Category dropdown on Statuses B is reset to Categories!$A$2:$A", async () => {
    const { api, backend } = setup(withCategories());
    api.setValidationAt(
      "Statuses",
      1,
      drifted(CATEGORY_RULE, "=Categories!$A$3:$A"),
    );
    await backend.ensureFormatting();
    expect(api.validationAt("Statuses", 1)).toEqual(CATEGORY_RULE);
  });

  it("single mode: a drifted D2 is reset to Statuses!$A$2:$A", async () => {
    const { api, backend } = setup(withCategories(), {
      validation: drifted(D2_RULE, "=Statuses!$A$3:$A"),
    });
    await backend.ensureFormatting();
    expect(api.validation()).toEqual(D2_RULE);
  });

  it("history mode: a drifted D2 is removed on the switch, not rewritten on format", async () => {
    const rule = drifted(D2_RULE, "=Statuses!$A$3:$A");
    const { api, backend } = setup(withCategories("history"), {
      validation: rule,
    });
    await backend.ensureFormatting();
    expect(api.validation()).toEqual(rule);
    await backend.setStatusMode("history");
    expect(api.validation()).toBeNull();
  });

  it("user rules and a missing Category dropdown are left alone", async () => {
    const userD2 = { ...drifted(D2_RULE, "=Statuses!$A$3:$A"), strict: true };
    const { api, backend } = setup(withCategories(), { validation: userD2 });
    await backend.ensureFormatting();
    expect(api.validation()).toEqual(userD2);
    expect(api.validationAt("Statuses", 1)).toBeNull();

    const userCat = drifted(CATEGORY_RULE, "=Categories!$C$2:$C");
    api.setValidationAt("Statuses", 1, userCat);
    await backend.ensureFormatting();
    expect(api.validationAt("Statuses", 1)).toEqual(userCat);
  });

  it("an intact dropdown adds no setDataValidation request", async () => {
    const { api, backend } = setup(withCategories(), { validation: D2_RULE });
    api.setValidationAt("Statuses", 1, CATEGORY_RULE);
    await backend.ensureFormatting();
    const sent = api.calls
      .filter((c) => c.method === "POST")
      .flatMap((c) => (c.body as { requests?: object[] }).requests ?? []);
    expect(sent.some((r) => "setDataValidation" in r)).toBe(false);
  });
});

describe("SheetsBackend Categories tab", () => {
  const withNames = (): TrackerTables => ({
    ...seedTables(),
    categories: categoriesNamesTable(),
  });
  const writes = (api: ReturnType<typeof setup>["api"]) =>
    api.calls.filter((c) => c.method === "POST");

  it("a missing tab is created with default fills and the rules use the defaults", async () => {
    const { api, backend } = setup(seedTables(), {}, { formatOnLoad: true });
    const { schema } = await backend.load();
    expect(colorOf(schema.categories, "In progress")).toBe("#D9EAD3");
    expect(schema.categories.map((c) => c.meaning)).toEqual(
      SEED_CATEGORIES.map((c) => c.meaning),
    );
    expect(normTable(api.tables().categories)).toEqual(
      normTable(categoriesNamesTable()),
    );
    expect(api.fills("Categories", 1)).toEqual(FILLS);
  });

  it("read asks for effectiveFormat of Categories!B2:B (theme colours resolve)", async () => {
    const { api, backend } = setup(withNames());
    await backend.load();
    const gets = api.calls.filter(
      (c) => c.method === "GET" && !c.path.includes("values:batchGet"),
    );
    const fillGets = gets.filter((c) =>
      c.query.fields?.[0]?.includes("effectiveFormat.backgroundColor"),
    );
    expect(fillGets).toHaveLength(1);
    expect(fillGets[0]?.query.ranges).toEqual(["'Categories'!B2:B"]);
    expect(fillGets[0]?.query.fields?.[0]).toBe(
      "sheets(data(rowData(values(effectiveFormat.backgroundColor))))",
    );
  });

  it("hex text with different fills: the fills win and the text is untouched", async () => {
    const t = categoriesNamesTable();
    t[4] = ["In progress", "#FF0000"];
    t[1] = ["Offer", "#00FF00"];
    const { api, backend } = setup(
      { ...seedTables(), categories: t },
      {},
      { formatOnLoad: true },
    );
    api.setFill("Categories", 4, 1, "#112233");
    api.setFill("Categories", 1, 1, "#445566");
    const { schema } = await backend.load();
    expect(colorOf(schema.categories, "In progress")).toBe("#112233");
    expect(colorOf(schema.categories, "Offer")).toBe("#445566");
    expect(api.tables().categories).toEqual(t);
    expect(api.fills("Categories", 1)).toEqual([
      "#445566",
      null,
      null,
      "#112233",
      null,
    ]);
  });

  it("a cleared In progress fill gives it no colour and no rule", async () => {
    const { api, backend } = setup(withNames(), {}, { formatOnLoad: true });
    api.setFill("Categories", 1, 1, "#B6D7A8");
    api.setFill("Categories", 5, 1, "#E8EAED");
    const { schema } = await backend.load();
    expect(schema.categories.map((c) => c.color)).toEqual([
      "#B6D7A8",
      null,
      null,
      null,
      "#E8EAED",
    ]);
    expect(api.fills("Categories", 1)).toEqual([
      "#B6D7A8",
      null,
      null,
      null,
      "#E8EAED",
    ]);
  });

  it("an existing tab gets no writes to its text or fills on format", async () => {
    const { api, backend } = setup(withNames(), {}, { formatOnLoad: true });
    api.setFill("Categories", 4, 1, "#00FF00");
    await backend.load();
    expect(api.tables().categories).toEqual(categoriesNamesTable());
    expect(api.fills("Categories", 1)).toEqual([
      null,
      null,
      null,
      "#00FF00",
      null,
    ]);
    const catId = api.sheetId("Categories");
    for (const call of writes(api))
      expect(JSON.stringify(call.body)).not.toContain(
        `"sheetId":${String(catId)}`,
      );
  });

  it("load reads the tab in the same batchGet (4 ranges, one call)", async () => {
    const { api, backend } = setup(withNames());
    await backend.load();
    const gets = api.calls.filter((c) => c.path.endsWith("values:batchGet"));
    expect(gets).toHaveLength(1);
    expect(gets[0]?.query.ranges).toEqual([
      "'Tracker'",
      "'Statuses'",
      "'Settings'",
      "'Categories'",
    ]);
  });
});

describe("recreated tabs get the header style and the Category dropdown", () => {
  it("with Statuses and Categories both gone, Categories is added before the validation", async () => {
    const { api, backend } = setup(seedTables(), {}, { formatOnLoad: true });
    await backend.load();
    api.deleteSheet("Statuses");
    api.deleteSheet("Categories");
    await backend.load();
    expect(api.sheetTitles()).toContain("Categories");
    expect(api.validationAt("Statuses", 1)).toEqual(CATEGORY_RULE);
    expect(api.headerStyle("Categories")).toEqual(styledHeader(3));
    expect(api.headerStyle("Statuses")).toEqual(styledHeader(2));
    expect(api.fills("Categories", 1)).toEqual(FILLS);
  });

  it("a deleted Categories tab comes back styled; an existing tab is not restyled", async () => {
    const { api, backend } = setup(seedTables(), {}, { formatOnLoad: true });
    await backend.load();
    expect(api.headerStyle("Statuses").cells).toEqual([]);
    api.deleteSheet("Categories");
    await backend.load();
    expect(api.headerStyle("Categories")).toEqual(styledHeader(3));
    expect(api.headerStyle("Statuses").cells).toEqual([]);
  });
});

describe("setSetting (add-page HLD §6)", () => {
  it("sends only Settings cells: no sort, no formatting requests", async () => {
    const { api, backend } = setup({
      ...seedTables(),
      categories: categoriesNamesTable(),
    });
    await backend.load();
    const before = api.calls.length;
    await backend.setSetting("freshHours", "24");
    const requests = api.calls
      .slice(before)
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap((c) => (c.body as { requests: object[] }).requests);
    expect(requests.length).toBeGreaterThan(0);
    for (const r of requests) {
      expect(Object.keys(r)).toEqual(["updateCells"]);
    }
    expect(settingAt(api.tables(), "Fresh posts window (hours)")).toBe("24");
  });
});

describe("setSetting on a missing Settings tab", () => {
  it("adds the tab and header with Settings requests only, no sort or formatting", async () => {
    const rest: TrackerTables = { ...seedTables() };
    delete rest.settings;
    const { api, backend } = setup({
      ...rest,
      categories: categoriesNamesTable(),
    });
    await backend.load();
    const before = api.calls.length;
    await backend.setSetting("freshHours", "24");
    const requests = api.calls
      .slice(before)
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap((c) => (c.body as { requests: object[] }).requests);
    const kinds = requests.map((r) => Object.keys(r)[0]);
    expect(kinds).toContain("addSheet");
    expect(kinds).not.toContain("sortRange");
    expect(kinds).not.toContain("addConditionalFormatRule");
    expect(kinds).not.toContain("setDataValidation");
    expect(settingAt(api.tables(), "Fresh posts window (hours)")).toBe("24");
  });
});

describe("createSheetsTracker seeds", () => {
  it("writes the default status and fresh window rows", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    const res = await createSheetsTracker(client, {
      title: "J",
      statusMode: "single",
    });
    const t = api.tables(res.spreadsheetId);
    expect(settingAt(t, "Default status")).toBe("Saved");
    expect(settingAt(t, "Fresh posts window (hours)")).toBe("12");
  });
});

describe("createSheetsTracker", () => {
  it.each(["single", "history"] as const)(
    "%s: three tabs, header row, Status mode setting",
    async (statusMode) => {
      const api = createFakeSheetsApi({ main: [] });
      const { client } = clientFor(api.fetch);
      const res = await createSheetsTracker(client, {
        title: "Job search",
        statusMode,
      });
      expect(res.name).toBe("Job search");
      expect(api.sheetTitles(res.spreadsheetId)).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      expect(api.validationAt("Statuses", 1, res.spreadsheetId)).toEqual(
        CATEGORY_RULE,
      );
      expect(normTable(api.tables(res.spreadsheetId).categories)).toEqual(
        normTable(categoriesNamesTable()),
      );
      expect(api.fills("Categories", 1, res.spreadsheetId)).toEqual(FILLS);
      const t = api.tables(res.spreadsheetId);
      expect(normTable(t.main)).toEqual([HEADER]);
      expect(normTable(t.statuses)).toEqual(
        normTable(statusesTable([...SEED_LABELS])),
      );
      expect(settingAt(t, "Status mode")).toBe(
        statusMode === "single" ? "Single" : "History",
      );
      expect(api.validation(res.spreadsheetId)).toEqual(
        statusMode === "single" ? D2_RULE : null,
      );
      expect(api.basicFilter(res.spreadsheetId)).toEqual({
        sheetId: 0,
        startRowIndex: 0,
        startColumnIndex: 0,
        endColumnIndex: HEADER.length,
      });
      const backend = new SheetsBackend(client, res.spreadsheetId, {
        formatOnLoad: false,
      });
      expect((await backend.load()).schema.statusMode).toBe(statusMode);
    },
  );

  it("fake rejects a basic filter on another sheet's id", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    await expect(
      client.post("spreadsheets", {
        properties: { title: "X" },
        sheets: [
          {
            properties: { sheetId: 5, title: "Tracker" },
            basicFilter: { range: { sheetId: 7 } },
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("fake Sheets API", () => {
  it("rejects request kinds it does not implement", async () => {
    const api = createFakeSheetsApi(seedTables());
    const { client } = clientFor(api.fetch);
    const err = await rejection(
      client.post(`spreadsheets/${api.spreadsheetId}:batchUpdate`, {
        requests: [{ mergeCells: {} }],
      }),
    );
    expect(err.message).toContain("mergeCells");
  });
});

describe("SheetsClient body errors on 2xx", () => {
  const fakeRes = (err: unknown) =>
    ({
      ok: true,
      status: 200,
      json: () => Promise.reject(err),
    }) as unknown as Response;

  it.each([
    [
      "a non-JSON body",
      "Unknown",
      () => new Response("not json", { status: 200 }),
    ],
    [
      "a body that fails mid-read",
      "Offline",
      () => fakeRes(new TypeError("network")),
    ],
    [
      "an aborted body",
      "Offline",
      () => fakeRes(new DOMException("aborted", "AbortError")),
    ],
  ] as const)("%s maps to %s", async (_name, code, make) => {
    const { client } = clientFor((async () => make()) as typeof fetch);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe(code);
  });
});

describe("D2 needs the Statuses tab (M2)", () => {
  const noStatuses = (mode: StatusMode): TrackerTables => ({
    main: seedTables().main,
    settings: settingsTable({ statusMode: mode }),
  });

  it("the fake rejects a D2 rule whose range names a missing sheet", async () => {
    const api = createFakeSheetsApi({ main: seedTables().main });
    const { client } = clientFor(api.fetch);
    const err = await rejection(
      client.post(`spreadsheets/${api.spreadsheetId}:batchUpdate`, {
        requests: [
          statusValidationRequest(api.sheetId("Tracker"), STATUS_COL, true),
        ],
      }),
    );
    expect(err.code).toBe("Unknown");
    expect(api.validation()).toBeNull();
  });

  it("format on load adds Statuses in the same batch, before the D2 rule", async () => {
    const { api, backend } = setup(noStatuses("single"), {}, {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await backend.load();
    expect(warn).not.toHaveBeenCalled();
    expect(api.sheetTitles()).toEqual([
      "Tracker",
      "Settings",
      "Categories",
      "Statuses",
    ]);
    expect(normTable(api.tables().statuses)).toEqual(
      normTable(statusesTable([...SEED_LABELS])),
    );
    expect(api.validation()).toEqual(D2_RULE);
    expect(api.rules().filter((r) => isOurFormula(r.formula))).toHaveLength(4);
    expect(settingAt(api.tables(), "Formatting version")).not.toBe("");
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(1);
  });

  it("setStatusMode('single') adds Statuses and the D2 rule", async () => {
    const { api, backend } = setup(noStatuses("history"));
    await backend.setStatusMode("single");
    expect(api.sheetTitles()).toContain("Statuses");
    expect(api.validation()).toEqual(D2_RULE);
    expect(settingAt(api.tables(), "Status mode")).toBe("Single");
  });

  it("history mode does not add Statuses", async () => {
    const { api, backend } = setup(noStatuses("single"));
    await backend.setStatusMode("history");
    expect(api.sheetTitles()).not.toContain("Statuses");
  });
});

describe("conditional-format range (M3)", () => {
  it("stops at the last non-empty header cell", async () => {
    const t = seedTables();
    t.main[0] = [...HEADER, "Recruiter", ""];
    const { api, backend } = setup(t, {}, {});
    await backend.ensureFormatting();
    const ours = api.rules().filter((r) => isOurFormula(r.formula));
    expect(ours).toHaveLength(4);
    for (const r of ours)
      expect(r.ranges).toEqual([
        {
          sheetId: api.sheetId("Tracker"),
          startRowIndex: 0,
          startColumnIndex: 0,
          endColumnIndex: HEADER.length + 1,
        },
      ]);
  });
});

describe("stale cached sheetId on a write (M4)", () => {
  it("a write retries once with fresh metadata after a tab was recreated", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.recreateSheet("Settings");
    await backend.setStatusMode("history");
    expect(settingAt(api.tables(), "Status mode")).toBe("History");
  });

  it("a recreated main tab: setStatus still lands", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.recreateSheet("Tracker");
    await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 3 },
      "Applied",
      ["Saved"],
    );
    expect(api.tables().main[2]?.[STATUS_COL]).toBe("Applied");
  });

  it("a persistent 400 is retried only once and stays Unknown", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.failOn(":batchUpdate", 400);
    api.failOn(":batchUpdate", 400);
    const err = await rejection(backend.setStatusMode("history"));
    expect(err.code).toBe("Unknown");
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(2);
  });

  it("a 5xx on a write is not retried by the backend", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.failOn(":batchUpdate", 503);
    const err = await rejection(backend.setStatusMode("history"));
    expect(err.code).toBe("Offline");
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(1);
  });
});

describe("number formats on insert (M5)", () => {
  it("insertRow keeps inherited non-date formats and formats only date cells", async () => {
    const { api, backend } = setup();
    const salary = HEADER.indexOf("Salary");
    const added = HEADER.indexOf("Added on");
    const updated = HEADER.indexOf("Updated on");
    const currency = { type: "CURRENCY", pattern: "$#,##0" };
    api.setNumberFormat(1, salary, currency);
    await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Saved",
      salary: "100",
      addedOn: "2026-11-19",
      updatedOn: "2026-11-19",
      notes: "=SUM(1)",
    });
    const row = must(api.tables().main[1]);
    expect(row[added]).toBe(46345);
    expect(row[updated]).toBe(46345);
    expect(row[HEADER.indexOf("Notes")]).toBe("=SUM(1)");
    expect(api.numberFormat(1, salary)).toEqual(currency);
    expect(api.numberFormat(2, salary)).toEqual(currency);
    // Both date cells are written on insert, so both get the date format.
    expect(api.numberFormat(1, added)).toEqual({
      type: "DATE",
      pattern: "yyyy-mm-dd",
    });
    expect(api.numberFormat(1, updated)).toEqual({
      type: "DATE",
      pattern: "yyyy-mm-dd",
    });
  });
});

describe("format on load without a Status column (M10)", () => {
  it("is skipped without an error or any formatting call", async () => {
    const { api, backend } = setup(
      {
        main: [
          ["Company", "Title"],
          ["Acme", "Engineer"],
        ],
        settings: settingsTable({ statusMode: "single" }),
      },
      {},
      {},
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rows } = await backend.load();
    expect(rows).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(false);
    expect(
      api.calls.some((c) =>
        c.query.fields?.[0]?.includes("conditionalFormats"),
      ),
    ).toBe(false);
  });
});

describe("HTTP status on errors (N1)", () => {
  it("a write is retried on a 400 but not on a 403", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.failOn(":batchUpdate", 403);
    const err = await rejection(backend.setStatusMode("history"));
    expect(err.status).toBe(403);
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(1);
  });
});

describe("view-only sheets skip format on load (C)", () => {
  const stale = (): TrackerTables => ({
    main: seedTables().main,
    settings: settingsTable({ statusMode: "single" }),
  });

  it("after a 403 on the formatting batch, later loads do not try again", async () => {
    const { api, backend } = setup(stale(), {}, {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(":batchUpdate", 403);
    const first = await backend.load();
    expect(first.rows).toHaveLength(2);
    expect(first.cosmeticRefused).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    const batches = () =>
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")).length;
    expect(batches()).toBe(1);
    expect((await backend.load()).cosmeticRefused).toBeUndefined();
    await backend.load();
    expect(batches()).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("an editable sheet loads without cosmeticRefused", async () => {
    const { backend } = setup(stale(), {}, {});
    expect("cosmeticRefused" in (await backend.load())).toBe(false);
  });

  it("a 403 that is not Forbidden does not mark the sheet view-only", async () => {
    const { api, backend } = setup(stale(), {}, {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(":batchUpdate", 503);
    expect((await backend.load()).cosmeticRefused).toBeUndefined();
  });

  it("a transient failure still retries on the next load", async () => {
    const { api, backend } = setup(stale(), {}, {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(":batchUpdate", 503);
    await backend.load();
    await backend.load();
    expect(api.validation()).toEqual(D2_RULE);
  });
});

describe("createSheetsTracker dropdown batches are independent", () => {
  it("a failed Category dropdown batch still writes the Status dropdown", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(":batchUpdate", 400);
    const res = await createSheetsTracker(client, {
      title: "Job search",
      statusMode: "single",
    });
    expect(warn).toHaveBeenCalled();
    expect(api.validationAt("Statuses", 1, res.spreadsheetId)).toBeNull();
    expect(api.validation(res.spreadsheetId)).toEqual(D2_RULE);
  });
});

describe("sorting rows (Sheets)", () => {
  const unsorted = (): TrackerTables => ({
    ...seedTables(),
    main: [
      HEADER,
      ["Acme", "Engineer", "", "Applied", 46082, 46082, "", ""],
      ["Globex", "Designer", "", "Saved", "", 46083, "", ""],
      ["Initech", "Analyst", "", "Offer", "", 46080, "", ""],
    ],
  });
  const batches = (api: ReturnType<typeof setup>["api"]) =>
    api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
  const moves = (api: ReturnType<typeof setup>["api"]) =>
    batches(api).flatMap((c) =>
      ((c.body as { requests: object[] }).requests ?? []).filter(
        (r) => "moveDimension" in r,
      ),
    );

  it("moveDimension moves values, number formats and fills with their rows", async () => {
    const { api, backend } = setup(
      unsorted(),
      {},
      { formatOnLoad: false, sortOnLoad: true },
    );
    api.setNumberFormat(3, 6, { type: "CURRENCY", pattern: "$#,##0" });
    api.setFill("Tracker", 3, 0, "#FF0000");
    await backend.load();
    expect(api.tables().main.map((r) => r[0])).toEqual([
      "Company",
      "Initech",
      "Globex",
      "Acme",
    ]);
    expect(api.numberFormat(1, 6)).toEqual({
      type: "CURRENCY",
      pattern: "$#,##0",
    });
    expect(api.numberFormat(3, 6)).toBeUndefined();
    expect(api.fills("Tracker", 0)[0]).toBe("#FF0000");
  });

  it("an insert sends its moves in the same single batchUpdate", async () => {
    const { api, backend } = setup(seedTables(), {}, {});
    await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Applied",
      updatedOn: "2026-12-01",
    });
    expect(batches(api)).toHaveLength(1);
    expect(moves(api).length).toBeGreaterThan(0);
    expect(api.tables().main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Umbrella",
      "Acme",
    ]);
  });

  it("setStatus returns the final row number and moves in the same batch", async () => {
    const { api, backend } = setup(unsorted(), {}, {});
    const res = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 3 },
      "Offer",
      ["Saved"],
    );
    expect(res.ref.rowNumber).toBe(2); // Offer, updated today: above Initech's older Offer
    expect(batches(api)).toHaveLength(1);
    expect(moves(api).length).toBeGreaterThan(0);
    expect(api.tables().main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Initech",
      "Acme",
    ]);
  });

  it("updateCells and addLabels never send moves", async () => {
    const { api, backend } = setup(unsorted(), {}, {});
    await backend.updateCells(
      { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
      { Notes: "x" },
      {},
    );
    await backend.addLabels([{ label: "Zed", category: "Offer" }]);
    expect(moves(api)).toHaveLength(0);
  });

  it("load sorts an out-of-order sheet in one batch; a second load writes nothing", async () => {
    const { api, backend } = setup(
      unsorted(),
      {},
      { formatOnLoad: false, sortOnLoad: true },
    );
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Initech", "Globex", "Acme"]);
    expect(batches(api)).toHaveLength(1);
    await backend.load();
    expect(batches(api)).toHaveLength(1);
  });

  it("formatOnLoad: false means no load-time sort", async () => {
    const { api, backend } = setup(unsorted(), {}, { formatOnLoad: false });
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Acme", "Globex", "Initech"]);
    expect(batches(api)).toHaveLength(0);
  });

  it("a failed load-time sort warns and returns the rows unsorted; a 403 stops further tries", async () => {
    const { api, backend } = setup(
      unsorted(),
      {},
      { formatOnLoad: false, sortOnLoad: true },
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(":batchUpdate", 403);
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Acme", "Globex", "Initech"]);
    expect(warn).toHaveBeenCalled();
    await backend.load();
    expect(batches(api)).toHaveLength(1);
  });
});

describe("SheetsClient resilience", () => {
  function resilient(fetchFn: typeof fetch, timeoutMs?: number) {
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const client = new SheetsClient({
      token: async () => "tok",
      dropToken: async () => {},
      fetch: fetchFn,
      sleep,
      random: () => 0,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    return { client, sleep };
  }

  it("GET 403 is Forbidden with its status and is not retried", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 403 }),
    );
    const { client, sleep } = resilient(fetchFn);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("Forbidden");
    expect(err.status).toBe(403);
    expect(err.message).toBe("Google refused access to this spreadsheet.");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("GET 429 with Retry-After waits that long, then succeeds", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("{}", { status: 429, headers: { "Retry-After": "2" } }),
      )
      .mockResolvedValueOnce(new Response('{"ok":1}', { status: 200 }));
    const { client, sleep } = resilient(fetchFn);
    await expect(client.get("spreadsheets/x")).resolves.toEqual({ ok: 1 });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("GET 503, 503, 200 backs off 500 then 1000 ms", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const { client, sleep } = resilient(fetchFn);
    await client.get("spreadsheets/x");
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([500, 1000]);
  });

  it("GET 403 RESOURCE_EXHAUSTED is RateLimited after 3 tries", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', {
          status: 403,
        }),
    );
    const { client } = resilient(fetchFn);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("RateLimited");
    expect(err.message).toBe("Google is limiting requests right now.");
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("POST 429 is RateLimited and POST 503 Offline, each tried once", async () => {
    for (const [status, code] of [
      [429, "RateLimited"],
      [503, "Offline"],
    ] as const) {
      const fetchFn = vi.fn<typeof fetch>(
        async () => new Response("{}", { status }),
      );
      const { client } = resilient(fetchFn);
      const err = await rejection(client.post("spreadsheets/x", {}));
      expect(err.code).toBe(code);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    }
  });

  it("GET 400 keeps the API message as Unknown", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response('{"error":{"message":"Bad range"}}', { status: 400 }),
    );
    const { client } = resilient(fetchFn);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("Unknown");
    expect(err.message).toBe("Bad range");
  });

  it("a request that never answers times out as Offline", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () =>
            rej(init.signal?.reason),
          );
        }),
    );
    const { client } = resilient(fetchFn, 10);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("Offline");
    expect(err.message).toBe("Google Sheets did not answer in time.");
  });
});

describe("formulas and undoStatus (board HLD §8.2, §8.3)", () => {
  const FORMULA_PATH = (c: { path: string }) => c.path.includes("/values/");
  const notesTables = (): TrackerTables => seedTables();
  const NOTES = STANDARD_COLUMNS.indexOf("Notes");

  it("load reads formulas in parallel", async () => {
    const api = createFakeSheetsApi(notesTables());
    api.setFormula(2, NOTES, "=A3&B3");
    let formulaStarted: () => void = () => {};
    const started = new Promise<void>((r) => (formulaStarted = r));
    const gated: typeof fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/values/")) formulaStarted();
      // The batchGet cannot answer until the formula read has been sent.
      if (url.includes("values:batchGet")) await started;
      return api.fetch(input, init);
    };
    const { client } = clientFor(gated);
    const backend = new SheetsBackend(client, api.spreadsheetId, {
      today: () => TODAY,
    });
    const res = await backend.load();
    expect(res.mainTabId).toBe(api.sheetId("Tracker"));
    expect(res.rows.find((r) => r.company === "Acme")?.formulas).toEqual([
      "Notes",
    ]);
    expect(res.rows.find((r) => r.company === "Globex")?.formulas).toBe(
      undefined,
    );
    const render = api.calls.find(FORMULA_PATH)?.query.valueRenderOption;
    expect(render).toEqual(["FORMULA"]);
  });

  it("formula read failure still loads", async () => {
    const { api, backend } = setup(notesTables(), {}, {});
    api.setFormula(2, NOTES, "=A3");
    api.failOn(`/values/${encodeURIComponent(quoteTitle("Tracker"))}`, 403);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await backend.load();
    expect(res.rows).toHaveLength(2);
    expect(res.rows.every((r) => r.formulas === undefined)).toBe(true);
  });

  it("read-only load skips the formula read", async () => {
    const { api, backend } = setup();
    await backend.load();
    expect(api.calls.some(FORMULA_PATH)).toBe(false);
  });

  it("writes ask for formulas even on a read-only backend", async () => {
    const { api, backend } = setup(notesTables());
    api.setFormula(2, NOTES, "=A3");
    await expect(
      backend.updateCells(
        { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
        { Notes: "x" },
        {},
      ),
    ).rejects.toMatchObject({ code: "FormulaCell" });
    expect(api.calls.filter((c) => c.path.endsWith(":batchUpdate"))).toEqual(
      [],
    );
  });

  it.each([
    [403, "Forbidden"],
    [429, "RateLimited"],
  ])(
    "a failed formula read (%s) fails updateCells without writing",
    async (status, code) => {
      const { api, backend } = setup(notesTables());
      api.setFormula(2, NOTES, "=A3");
      for (let n = 0; n < 5; n++)
        // outlasts the client's GET retries
        api.failOn(
          `/values/${encodeURIComponent(quoteTitle("Tracker"))}`,
          status,
        );
      await expect(
        backend.updateCells(
          { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
          { Notes: "x" },
          {},
        ),
      ).rejects.toMatchObject({ code });
      expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(
        false,
      );
    },
  );

  it("undoStatus does not read formulas", async () => {
    const { api, backend } = setup();
    const moved = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Tech interview",
      ["Saved"],
    );
    api.calls.length = 0;
    await backend.undoStatus(moved.ref, moved.transition.undo, "2026-11-18", [
      "Tech interview",
    ]);
    expect(api.calls.some(FORMULA_PATH)).toBe(false);
  });

  it("a sort on load keeps the formula marks with their rows", async () => {
    const t = seedTables();
    t.main = [HEADER, t.main[2] as never, t.main[1] as never]; // Acme above Globex: unsorted
    const api = createFakeSheetsApi(t);
    api.setFormula(1, NOTES, "=A2"); // Acme's Notes
    const { client } = clientFor(api.fetch);
    const backend = new SheetsBackend(client, api.spreadsheetId, {
      today: () => TODAY,
      formatOnLoad: true,
      sortOnLoad: true,
    });
    const res = await backend.load();
    expect(res.rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(res.rows[1]?.formulas).toEqual(["Notes"]);
    expect(res.rows[0]?.formulas).toBeUndefined();
  });

  it("undoStatus is one batchUpdate with the row moves", async () => {
    const { api, backend } = setup();
    const moved = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Tech interview",
      ["Saved"],
    );
    api.calls.length = 0;
    const back = await backend.undoStatus(
      moved.ref,
      moved.transition.undo,
      "2026-11-18",
      ["Tech interview"],
    );
    const updates = api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
    expect(updates).toHaveLength(1);
    const reqs = (updates[0]?.body as { requests: object[] }).requests;
    expect(reqs.some((r) => "updateCells" in r)).toBe(true);
    expect(reqs.some((r) => "moveDimension" in r)).toBe(true);
    expect(back.rowNumber).toBe(2);
    expect(api.tables().main[1]?.[0]).toBe("Globex");
  });
});

describe("typed user cells (board HLD §8.3)", () => {
  const VALUES_PATH = (c: { path: string }) => c.path.includes("/values/");
  const DUE = HEADER.length; // user column after the standard ones
  const DATE = 46372; // 2026-12-31 as a serial
  const dueTables = (): TrackerTables => {
    const t = seedTables();
    t.main = [
      [...HEADER, "Due"],
      [...(t.main[1] as never[]), DATE], // Globex
      [...(t.main[2] as never[]), "later"], // Acme
    ];
    return t;
  };
  const GLOBEX = { key: rowKey("Globex", "Designer"), rowNumber: 2 };

  it("reads a date cell as the text the sheet shows and marks it typed", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    const { rows } = await backend.load();
    const globex = rows.find((r) => r.company === "Globex");
    expect(globex?.extra.Due).toBe("12/31/2026");
    expect(globex?.typed).toEqual(["Due"]);
    const acme = rows.find((r) => r.company === "Acme");
    expect(acme?.extra.Due).toBe("later");
    expect(acme?.typed).toBeUndefined();
    const render = api.calls.filter(VALUES_PATH).map((c) => c.query);
    expect(render).toEqual([
      expect.objectContaining({ valueRenderOption: ["FORMATTED_VALUE"] }),
    ]);
  });

  it("reads a boolean cell as TRUE and marks it typed", async () => {
    const t = dueTables();
    t.main = t.main.map((r, i) => (i === 2 ? [...r.slice(0, DUE), true] : r)); // Acme's Due holds a boolean
    const { backend } = setup(t);
    const { rows } = await backend.load();
    const acme = rows.find((r) => r.company === "Acme");
    expect(acme?.extra.Due).toBe("TRUE");
    expect(acme?.typed).toEqual(["Due"]);
  });

  it("a failed formatted read still loads and marks the cell with the raw text", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    api.failOn(`/values/${encodeURIComponent(quoteTitle("Tracker"))}`, 403);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rows } = await backend.load();
    const globex = rows.find((r) => r.company === "Globex");
    expect(globex?.extra.Due).toBe(String(DATE));
    expect(globex?.typed).toEqual(["Due"]);
  });

  it("makes no extra read without user columns or without typed cells", async () => {
    const plain = setup();
    await plain.backend.load();
    expect(plain.api.calls.some(VALUES_PATH)).toBe(false);
    const t = dueTables();
    t.main = t.main.map((r, i) => (i === 1 ? [...r.slice(0, DUE), "x"] : r));
    const texts = setup(t);
    await texts.backend.load();
    expect(texts.api.calls.some(VALUES_PATH)).toBe(false);
  });

  it("does not mark the tracker's own columns", async () => {
    const { backend } = setup(dueTables());
    const { rows } = await backend.load();
    expect(
      rows.every((r) => r.typed === undefined || r.typed[0] === "Due"),
    ).toBe(true);
    expect(rows.find((r) => r.company === "Globex")?.updatedOn).toBe(
      "2026-03-02",
    );
  });

  it("updateCells refuses a typed cell, writes nothing, and allows its neighbours", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    await expect(
      backend.updateCells(GLOBEX, { Due: "soon" }, {}),
    ).rejects.toMatchObject({
      code: "TypedCell",
      message:
        "This cell holds a number or a date in the sheet. Edit it there.",
    });
    expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(false);
    await backend.updateCells(GLOBEX, { Notes: "hi" }, {});
    expect(api.tables().main[1]?.[STANDARD_COLUMNS.indexOf("Notes")]).toBe(
      "hi",
    );
  });

  it("an expected check on a typed cell compares the displayed text", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    await expect(
      backend.updateCells(GLOBEX, { Notes: "hi" }, { Due: "12/31/2026" }),
    ).resolves.toEqual(GLOBEX);
    await expect(
      backend.updateCells(GLOBEX, { Notes: "yo" }, { Due: String(DATE) }),
    ).rejects.toMatchObject({
      code: "Conflict",
      current: { Due: "12/31/2026" },
    });
  });

  it("a save reads the typed marks without the shown text; a load and an expected on an unchanged typed cell still read it", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    const shownReads = () =>
      api.calls
        .filter(VALUES_PATH)
        .filter((c) => JSON.stringify(c.query).includes("FORMATTED_VALUE"))
        .length;
    await backend.load();
    expect(shownReads()).toBe(1);
    await backend.updateCells(GLOBEX, { Notes: "hi" }, { Notes: "" });
    expect(shownReads()).toBe(1);
    await expect(
      backend.updateCells(GLOBEX, { Due: "soon" }, { Due: "stale" }),
    ).rejects.toMatchObject({ code: "TypedCell" });
    expect(shownReads()).toBe(1);
    await backend.updateCells(GLOBEX, { Notes: "yo" }, { Due: "12/31/2026" });
    expect(shownReads()).toBe(2);
  });

  it("a sort on load keeps the typed marks with their rows", async () => {
    const t = dueTables();
    t.main = [t.main[0] as never, t.main[2] as never, t.main[1] as never]; // Acme above Globex: unsorted
    const api = createFakeSheetsApi(t);
    api.setShown(2, DUE, "12/31/2026"); // Globex, still at row index 2 before the sort
    const { client } = clientFor(api.fetch);
    const backend = new SheetsBackend(client, api.spreadsheetId, {
      today: () => TODAY,
      formatOnLoad: true,
      sortOnLoad: true,
    });
    const res = await backend.load();
    expect(res.rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(res.rows[0]?.typed).toEqual(["Due"]);
    expect(res.rows[0]?.extra.Due).toBe("12/31/2026");
    expect(res.rows[1]?.typed).toBeUndefined();
  });
});
