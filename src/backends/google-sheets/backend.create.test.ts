import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { categoriesNamesTable } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import type { TrackerTables } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import { normTable, settingAt } from "@@/test/contracts/backend/harness";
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
    "%s: five tabs, header row, Status mode setting",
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
      expect(normTable(api.tables(res.spreadsheetId).details)).toEqual([
        ["Name", "Value"],
        ["Full name"],
        ["Email"],
        ["Phone"],
        ["LinkedIn"],
        ["GitHub"],
        ["Website"],
      ]);
      expect(api.headerStyle("My details", res.spreadsheetId)).toEqual({
        ...api.headerStyle("Statuses", res.spreadsheetId),
      });
      const details = api.tab("My details", res.spreadsheetId);
      for (const col of [0, 1])
        expect(details.numberFormat(1, col)).toEqual({ type: "TEXT" });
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

describe("createSheetsTracker format batches are independent", () => {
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

  it("a failed text format of My details keeps the tracker and its tab", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // History mode: the Category dropdown's batch goes first, then the text format.
    const post = client.post.bind(client);
    let batches = 0;
    vi.spyOn(client, "post").mockImplementation((path, body) => {
      if (path.endsWith(":batchUpdate") && ++batches === 2) api.failNext(400);
      return post(path, body);
    });
    const res = await createSheetsTracker(client, {
      title: "Job search",
      statusMode: "history",
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(batches).toBe(2);
    const { details } = await new SheetsBackend(client, res.spreadsheetId, {
      formatOnLoad: false,
    }).load();
    expect(details).toHaveLength(6);
  });
});
