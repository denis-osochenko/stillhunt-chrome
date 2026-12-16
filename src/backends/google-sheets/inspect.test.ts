import { describe, expect, it } from "vitest";
import { createFakeSheetsApi } from "../../../test/fakes/fake-sheets-api";
import { STANDARD_COLUMNS } from "../../tracker/columns";
import { SheetsClient } from "./client";
import { inspectSpreadsheet } from "./inspect";

function clientFor(api: ReturnType<typeof createFakeSheetsApi>) {
  return new SheetsClient({
    token: async () => "tok",
    dropToken: async () => {},
    fetch: api.fetch,
  });
}

describe("inspectSpreadsheet", () => {
  it("a tracker sheet previews as a tracker with nothing missing", async () => {
    const api = createFakeSheetsApi({
      main: [[...STANDARD_COLUMNS], ["Acme", "Engineer"], [], ["Beta", "Dev"]],
      statuses: [["Label"]],
      settings: [["Key", "Value"]],
      categories: [["Name", "Color"]],
    });
    expect(await inspectSpreadsheet(clientFor(api), api.spreadsheetId)).toEqual(
      {
        tab: "Tracker",
        isTracker: true,
        missingColumns: [],
        missingTabs: [],
        dataRows: 2,
      },
    );
  });

  it("a foreign sheet lists the missing columns and tabs and its first tab", async () => {
    const api = createFakeSheetsApi(
      { main: [["Name", "Title", "Notes"], ["x", "y"], ["a"], [" "]] },
      { mainTitle: "Budget" },
    );
    expect(await inspectSpreadsheet(clientFor(api), api.spreadsheetId)).toEqual(
      {
        tab: "Budget",
        isTracker: false,
        missingColumns: [
          "Company",
          "Link",
          "Status",
          "Added on",
          "Updated on",
          "Salary",
        ],
        missingTabs: ["Statuses", "Categories", "Settings"],
        dataRows: 2,
      },
    );
  });

  it("an empty sheet is not a tracker and has no rows", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const p = await inspectSpreadsheet(clientFor(api), api.spreadsheetId);
    expect(p).toMatchObject({ isTracker: false, dataRows: 0 });
    expect(p.missingColumns).toEqual([...STANDARD_COLUMNS]);
  });

  it("inspect sends no write request", async () => {
    const api = createFakeSheetsApi({ main: [["Name"], ["x"]] });
    await inspectSpreadsheet(clientFor(api), api.spreadsheetId);
    expect(api.calls).toHaveLength(2);
    expect(api.calls.every((c) => c.method === "GET")).toBe(true);
  });
});
