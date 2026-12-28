import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { must } from "@@/test/helpers/must";
import { categoriesNamesTable, normalizeHex } from "@/tracker/categories";
import { formattingVersion, ruleSpecs } from "@/tracker/colors";
import { isOurFormula } from "@/tracker/formulas";
import { DETAILS_TITLE, seedDetailsTable } from "@/tracker/details";
import { rowKey } from "@/tracker/keys";
import { normTable, settingAt } from "@@/test/contracts/backend/harness";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import {
  clientFor,
  D2_RULE,
  FILLS,
  HEADER,
  rejection,
  seedTables,
  setup,
  STATUS_COL,
} from "@@/test/helpers/sheets-backend";
import { DRIVE_FILES, moveToFolder, SheetsBackend } from "./backend";
import { quoteTitle, rangeTitle } from "./mapping";

afterEach(() => {
  vi.restoreAllMocks();
});

runBackendContract("google-sheets", async (seed) => {
  const api = createFakeSheetsApi(seed.tables, {
    ...(seed.userRules ? { userRules: seed.userRules } : {}),
    ...(seed.ourRules ? { ourRules: seed.ourRules } : {}),
    ...(seed.details
      ? { extraTabs: [{ title: DETAILS_TITLE, values: seed.details }] }
      : {}),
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
    readDetails: async () => api.tab(DETAILS_TITLE)?.values,
    readRules: async () => {
      const formulas = api.rules().map((r) => r.formula);
      return {
        ours: formulas.filter(isOurFormula).length,
        user: formulas.filter((f) => !isOurFormula(f)),
      };
    },
  };
});

describe("moveToFolder", () => {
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
    const { api, backend } = setup(seedTables(), {
      extraTabs: [{ title: DETAILS_TITLE, values: seedDetailsTable() }],
    });
    await backend.load();
    await backend.load();
    const meta = api.calls.filter(
      (c) =>
        c.method === "GET" && c.path === `spreadsheets/${api.spreadsheetId}`,
    );
    expect(meta).toHaveLength(1);
    expect(must(meta[0]).query.fields).toEqual([
      "properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount)))",
    ]);
    const gets = api.calls.filter((c) => c.path.endsWith("values:batchGet"));
    expect(gets).toHaveLength(2);
    expect(must(gets[0]).query).toMatchObject({
      ranges: ["'Tracker'", "'Statuses'", "'Settings'", "'My details'"],
      valueRenderOption: ["UNFORMATTED_VALUE"],
      dateTimeRenderOption: ["SERIAL_NUMBER"],
    });
  });

  it("reads the metadata once per load while the My details tab does not exist", async () => {
    const { api, backend } = setup();
    const metaReads = () =>
      api.calls.filter((c) => c.path === `spreadsheets/${api.spreadsheetId}`)
        .length;
    await backend.load();
    expect(metaReads()).toBe(1);
    await backend.load();
    expect(metaReads()).toBe(2);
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

describe("HTTP status on errors (N1)", () => {
  it("a 403 on a write keeps its status and is sent once, not retried", async () => {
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
