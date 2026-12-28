import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { categoriesNamesTable } from "@/tracker/categories";
import { seedDetailsTable } from "@/tracker/details";
import { SEED_LABELS } from "@/tracker/labels";
import type { TrackerTables } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import { normTable, settingAt } from "@@/test/contracts/backend/harness";
import { must } from "@@/test/helpers/must";
import {
  clientFor,
  CATEGORY_RULE,
  D2_RULE,
  FILLS,
  HEADER,
  seedTables,
  setup,
} from "@@/test/helpers/sheets-backend";
import { createSheetsTracker, SheetsBackend } from "./backend";

afterEach(() => {
  vi.restoreAllMocks();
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
    "%s: the tabs, header row, Status mode setting",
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
        "My details",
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

  it("creates the tracker with a fifth tab, My details", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    const { spreadsheetId: id } = await createSheetsTracker(client, {
      title: "J",
      statusMode: "single",
    });
    expect(api.sheetTitles(id)).toHaveLength(5);
    expect(api.sheetTitles(id).at(-1)).toBe("My details");
    const tab = must(api.tab("My details", id));
    expect(tab.values).toEqual(
      seedDetailsTable().map((r) => r.map((c) => (c === "" ? null : c))),
    );
    const text = { type: "TEXT" };
    expect(tab.formats[0]?.[0]).toEqual(text);
    expect(tab.formats[1]?.[0]).toEqual(text);
    expect(tab.formats[1]?.[1]).toEqual(text);
    const header = { bold: true, fill: "#F1F3F4", border: "SOLID" };
    expect(api.headerStyle("My details", id)).toEqual({
      frozenRows: 1,
      cells: [header, header],
    });
  });

  it("sends the tab in the one spreadsheets.create request", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    await createSheetsTracker(client, { title: "J", statusMode: "single" });
    const creates = api.calls.filter(
      (c) => c.method === "POST" && c.path === "spreadsheets",
    );
    expect(creates).toHaveLength(1);
    expect(JSON.stringify(creates[0]?.body)).toContain("My details");
    const updates = api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
    expect(JSON.stringify(updates)).not.toContain("My details");
  });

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
