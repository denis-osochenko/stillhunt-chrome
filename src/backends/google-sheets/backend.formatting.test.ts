import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSheetsApi } from "@@/test/fakes/fake-sheets-api";
import { must } from "@@/test/helpers/must";
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { isOurFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import type { TrackerTables } from "@/tracker/parse";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { CategoryDef, StatusMode } from "@/tracker/types";
import { normTable, settingAt } from "@@/test/contracts/backend/harness";
import {
  CATEGORY_RULE,
  clientFor,
  D2_RULE,
  FILLS,
  HEADER,
  rejection,
  seedTables,
  setup,
  STATUS_COL,
} from "@@/test/helpers/sheets-backend";
import { FORMAT_FIELDS } from "./api-types";
import { statusValidationRequest } from "./format-requests";

afterEach(() => {
  vi.restoreAllMocks();
});

const colorOf = (cs: CategoryDef[], name: string): string | null | undefined =>
  cs.find((c) => c.name === name)?.color;

const GREY = "#F1F3F4";

const styledHeader = (n: number) => ({
  frozenRows: 1,
  cells: Array.from({ length: n }, () => ({
    bold: true,
    fill: GREY,
    border: "SOLID",
  })),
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
