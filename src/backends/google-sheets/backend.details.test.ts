import { describe, expect, it } from "vitest";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { normTable } from "@@/test/contracts/backend/harness";
import { must } from "@@/test/helpers/must";
import { seedTables, setup } from "@@/test/helpers/sheets-backend";
import { detailsTable, predefinedDetails } from "@/tracker/details";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import { quoteTitle } from "./mapping";

type FakeApi = ReturnType<typeof createFakeSheetsApi>;

/** Hand-edited tab: extra columns, an ignored row, trailing blank rows. */
const EDITED: Cell[][] = [
  ["Name", "Value"],
  ["Full name", "Alex", "", "keep A"],
  ["", "no name here", "keep B"],
  ["Email", "a@x.io", "keep C"],
  ["Phone", "+48 1", "", "", "keep E"],
  [],
  [],
];

const withDetails = (details?: Cell[][]): TrackerTables => ({
  ...seedTables(),
  ...(details === undefined ? {} : { details }),
});

/** The requests of every batchUpdate sent so far, in order. */
function requestsOf(api: FakeApi): object[] {
  return api.calls
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .flatMap((c) => (c.body as { requests: object[] }).requests);
}

function countCalls(api: FakeApi, suffix: string): number {
  return api.calls.filter((c) => c.path.endsWith(suffix)).length;
}

/** The stored My details tab, trimmed (cleared cells read as null). */
function stored(api: FakeApi): string[][] {
  return normTable(api.tables().details);
}

describe("My details on Google Sheets: reads", () => {
  it("load reads the My details tab with the main tab, and adds nothing", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    const { details } = await backend.load();
    expect(details).toEqual([
      { name: "Full name", value: "Alex" },
      { name: "Email", value: "a@x.io" },
      { name: "Phone", value: "+48 1" },
    ]);
    const batch = must(
      api.calls.find((c) => c.path.endsWith("values:batchGet")),
    );
    expect(batch.query.ranges).toContain("'My details'");
  });

  it("reads a date or boolean typed by hand in My details as the text the tab shows", async () => {
    const { api, backend } = setup(
      withDetails([
        ["Name", "Value"],
        ["Start", 46387],
        ["Remote", true],
        ["Email", "a@x.io"],
      ]),
    );
    api.setTabShown("My details", 1, 1, "12/31/2026");
    api.setTabShown("My details", 2, 1, "TRUE");
    const { details } = await backend.load();
    expect(details).toEqual([
      { name: "Start", value: "12/31/2026" },
      { name: "Remote", value: "TRUE" },
      { name: "Email", value: "a@x.io" },
    ]);
  });

  it("a failed read of the shown text keeps the raw value and still loads", async () => {
    const { api, backend } = setup(
      withDetails([
        ["Name", "Value"],
        ["Start", 46387],
      ]),
    );
    api.failOn(`/values/${encodeURIComponent(quoteTitle("My details"))}`, 403);
    const { details } = await backend.load();
    expect(details).toEqual([{ name: "Start", value: "46387" }]);
  });

  it("load on a missing tab gives the predefined names and writes nothing", async () => {
    const { api, backend } = setup(withDetails());
    const before = api.sheetTitles();
    expect((await backend.load()).details).toEqual(predefinedDetails());
    expect(api.sheetTitles()).toEqual(before);
    expect(requestsOf(api)).toEqual([]);
  });

  it("ensureSchema does not add a missing My details tab", async () => {
    const { api, backend } = setup(withDetails());
    await backend.ensureSchema();
    expect(api.sheetTitles()).not.toContain("My details");
  });
});

describe("My details on Google Sheets: the first write on a missing tab", () => {
  it("adds the tab with the header, the predefined names and the change in one batch", async () => {
    const { api, backend } = setup(withDetails());
    await backend.setDetailValue("Phone", "+48 555");
    expect(api.sheetTitles()).toContain("My details");
    const batches = api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
    expect(batches).toHaveLength(1);
    const reqs = requestsOf(api);
    expect(reqs[0]).toMatchObject({
      addSheet: { properties: { title: "My details" } },
    });
    expect(stored(api)).toEqual(
      normTable(
        detailsTable(
          predefinedDetails().map((d) =>
            d.name === "Phone" ? { ...d, value: "+48 555" } : d,
          ),
        ),
      ),
    );
  });

  it("writes a blank tab with the whole table, not row edits", async () => {
    const { api, backend } = setup(withDetails([[], ["", ""]]));
    await backend.removeDetail("Email");
    expect(stored(api).map((r) => r[0])).not.toContain("Email");
    expect(requestsOf(api).every((r) => "updateCells" in r)).toBe(true);
    expect(requestsOf(api).some((r) => "deleteDimension" in r)).toBe(false);
  });
});

describe("My details on Google Sheets: row and cell writes", () => {
  it("setDetailValue makes one fresh read and one cell write", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    const reads = countCalls(api, "values:batchGet");
    await backend.setDetailValue("Phone", "+48 555");
    expect(countCalls(api, "values:batchGet")).toBe(reads + 1);
    expect(countCalls(api, ":batchUpdate")).toBe(1);
    expect(requestsOf(api)).toEqual([
      {
        updateCells: {
          start: { sheetId: expect.any(Number), rowIndex: 4, columnIndex: 1 },
          rows: [
            { values: [{ userEnteredValue: { stringValue: "+48 555" } }] },
          ],
          fields: "userEnteredValue",
        },
      },
    ]);
    expect(stored(api)[4]).toEqual(["Phone", "+48 555", "", "", "keep E"]);
  });

  it("renameDetail writes only the Name cell", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    await backend.renameDetail("Email", "Mail");
    expect(requestsOf(api)).toMatchObject([
      {
        updateCells: {
          start: { rowIndex: 3, columnIndex: 0 },
          rows: [{ values: [{ userEnteredValue: { stringValue: "Mail" } }] }],
        },
      },
    ]);
  });

  it("writes values as stringValue, never formulaValue, so = + and 0 stay text", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    await backend.setDetailValue("Full name", "=1+1");
    await backend.addDetail("Website", "0012");
    expect(JSON.stringify(api.calls)).not.toContain("formulaValue");
    expect(stored(api)[1]?.[1]).toBe("=1+1");
    expect(stored(api)[5]?.[1]).toBe("0012");
    expect((await backend.load()).details).toContainEqual({
      name: "Website",
      value: "0012",
    });
  });

  it("addDetail writes after the last used row, as one updateCells of two cells", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    await backend.addDetail("Website", "x.io");
    expect(requestsOf(api)).toEqual([
      {
        updateCells: {
          start: { sheetId: expect.any(Number), rowIndex: 5, columnIndex: 0 },
          rows: [
            {
              values: [
                { userEnteredValue: { stringValue: "Website" } },
                { userEnteredValue: { stringValue: "x.io" } },
              ],
            },
          ],
          fields: "userEnteredValue",
        },
      },
    ]);
    expect(stored(api)[5]).toEqual(["Website", "x.io"]);
  });

  it("addDetail on a tab of a thousand rows grows the grid first", async () => {
    const full: Cell[][] = [
      ["Name", "Value"],
      ...Array.from({ length: 999 }, (_, i) => [`n${i}`, "v"]),
    ];
    const { api, backend } = setup(withDetails(full));
    await backend.addDetail("Last", "z");
    const reqs = requestsOf(api);
    expect(reqs[0]).toMatchObject({
      appendDimension: { dimension: "ROWS", length: 1 },
    });
    expect(stored(api).slice(-1)[0]).toEqual(["Last", "z"]);
  });

  it("removeDetail deletes the row with deleteDimension", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    await backend.removeDetail("Email");
    const sheetId = api.sheetId("My details");
    expect(requestsOf(api)).toEqual([
      {
        deleteDimension: {
          range: {
            sheetId,
            dimension: "ROWS",
            startIndex: 3,
            endIndex: 4,
          },
        },
      },
    ]);
    expect(stored(api)).toEqual(normTable(EDITED.filter((_, i) => i !== 3)));
  });

  it("restoreDetail inserts a row, then writes its Name and Value", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    await backend.removeDetail("Email");
    const before = requestsOf(api).length;
    await backend.restoreDetail("Email", "a@x.io", "Full name");
    const reqs = requestsOf(api).slice(before);
    expect(reqs[0]).toEqual({
      insertDimension: {
        range: {
          sheetId: api.sheetId("My details"),
          dimension: "ROWS",
          startIndex: 2,
          endIndex: 3,
        },
        inheritFromBefore: false,
      },
    });
    expect(reqs[1]).toMatchObject({
      updateCells: {
        start: { rowIndex: 2, columnIndex: 0 },
        rows: [
          {
            values: [
              { userEnteredValue: { stringValue: "Email" } },
              { userEnteredValue: { stringValue: "a@x.io" } },
            ],
          },
        ],
      },
    });
    expect(stored(api)[2]).toEqual(["Email", "a@x.io"]);
    expect(stored(api)[3]).toEqual(["", "no name here", "keep B"]);
  });
});

describe("My details on Google Sheets: refusals and stale tabs", () => {
  it("a refused name writes nothing and sends no batch", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    const before = stored(api);
    await expect(backend.addDetail("Email", "")).rejects.toBeInstanceOf(
      TrackerError,
    );
    await expect(backend.removeDetail("Fax")).rejects.toMatchObject({
      code: "RowNotFound",
    });
    expect(countCalls(api, ":batchUpdate")).toBe(0);
    expect(stored(api)).toEqual(before);
  });

  it("a batch the API refuses fails with its code and changes nothing", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    api.failOn(":batchUpdate", 403);
    await expect(backend.setDetailValue("Phone", "1")).rejects.toMatchObject({
      code: "Forbidden",
    });
    expect(stored(api)[4]?.[1]).toBe("+48 1");
  });

  it("retries once with a fresh sheet id after the tab was recreated", async () => {
    const { api, backend } = setup(withDetails(EDITED));
    await backend.load(); // caches the metadata with the current sheet id
    api.recreateSheet("My details");
    await backend.setDetailValue("Phone", "+48 9");
    expect(stored(api)[4]?.[1]).toBe("+48 9");
  });
});
