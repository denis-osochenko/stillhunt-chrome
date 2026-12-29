import { describe, expect, it } from "vitest";
import type { FakeSheetsApi } from "@@/test/fakes/sheets/api";
import { memoryRemovedLog } from "@@/test/helpers/removed-log";
import { rejection, seedTables, setup } from "@@/test/helpers/sheets-backend";
import type { DetailOp, RemovedDetail } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";

const TAB = "My details";
const TEXT = { userEnteredFormat: { numberFormat: { type: "TEXT" } } };
const table = (): Cell[][] => [
  ["Name", "Value", "Note"],
  ["Email", "a@example.com", "home"],
  ["Phone", "+48 1", ""],
  ["GitHub", "", ""],
];
const withDetails = (details: Cell[][] = table()) =>
  setup({ ...seedTables(), details });

const requestsOf = (api: FakeSheetsApi): Record<string, unknown>[] =>
  api.calls
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .flatMap(
      (c) => (c.body as { requests: Record<string, unknown>[] }).requests,
    );
const kinds = (api: FakeSheetsApi) =>
  requestsOf(api).map((r) => Object.keys(r)[0]);

async function removed(
  { backend }: Pick<ReturnType<typeof setup>, "backend">,
  name: string,
): Promise<RemovedDetail> {
  const log = memoryRemovedLog();
  await backend.changeDetail({ type: "removeDetail", name, id: "r1" }, log);
  const row = await log.get("r1");
  if (!row) throw new Error("the row was not kept");
  // Undo gets it back from storage.
  return JSON.parse(JSON.stringify(row)) as RemovedDetail;
}

describe("changeDetail: values are text", () => {
  it.each(["+48 555 010 199", "007", "=1+1", "45000", "2026-01-02", "TRUE"])(
    "stores %s as a string and reads it back unchanged",
    async (value) => {
      const { api, backend } = withDetails();
      await backend.changeDetail({ type: "setDetail", name: "Phone", value });
      expect(requestsOf(api)).toEqual([
        {
          updateCells: {
            start: { sheetId: 1005, rowIndex: 2, columnIndex: 1 },
            rows: [
              {
                values: [{ userEnteredValue: { stringValue: value }, ...TEXT }],
              },
            ],
            fields: "userEnteredValue,userEnteredFormat.numberFormat",
          },
        },
      ]);
      const { details } = await backend.load();
      expect(details?.[1]).toEqual({ name: "Phone", value });
    },
  );

  it("reads a number typed by hand as the sheet shows it", async () => {
    const { api, backend } = withDetails();
    api.editCell(TAB, 2, 1, { value: 48555, shown: "48 555" });
    expect((await backend.load()).details?.[1]?.value).toBe("48 555");
    await backend.changeDetail({
      type: "setDetail",
      name: "Phone",
      value: "48 555",
    });
    expect(requestsOf(api)).toEqual([]);
  });
});

describe("changeDetail: the grid", () => {
  const add: DetailOp = { type: "addDetail", name: "City", value: "Oslo" };
  it("grows a full grid before adding", async () => {
    const { api, backend } = withDetails([["Name"], ["Email"]]);
    api.resizeGrid(TAB, { rowCount: 2, columnCount: 1 });
    await backend.changeDetail(add);
    expect(api.tables().details?.[2]).toEqual(["City", "Oslo"]);
    expect(api.grid(TAB)).toMatchObject({ rowCount: 3, columnCount: 2 });
  });

  it("grows a small blank tab before filling it", async () => {
    const { api, backend } = withDetails([]);
    api.resizeGrid(TAB, { rowCount: 1, columnCount: 1 });
    await backend.changeDetail(add);
    expect(api.tables().details?.[7]).toEqual(["City", "Oslo"]);
    expect(api.sheetId(TAB)).toBe(1005);
  });

  it("removes the only row left besides a frozen header, and restores it", async () => {
    const s = withDetails([
      ["Name", "Value"],
      ["Email", "x"],
    ]);
    await s.api.fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${s.api.spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        headers: { Authorization: "Bearer t" },
        body: JSON.stringify({
          requests: [
            {
              updateSheetProperties: {
                properties: {
                  sheetId: 1005,
                  gridProperties: { frozenRowCount: 1 },
                },
                fields: "gridProperties.frozenRowCount",
              },
            },
          ],
        }),
      },
    );
    s.api.resizeGrid(TAB, { rowCount: 2 });
    const row = await removed(s, "Email");
    expect((await s.backend.load()).details).toEqual([]);
    await s.backend.changeDetail({ type: "restoreDetail", row });
    expect((await s.backend.load()).details).toEqual([
      { name: "Email", value: "x" },
    ]);
  });

  it("restores below the last row of the grid", async () => {
    const s = withDetails();
    const row = await removed(s, "GitHub");
    s.api.resizeGrid(TAB, { rowCount: 3 });
    await s.backend.changeDetail({ type: "restoreDetail", row });
    expect(s.api.cell(TAB, 3, 0).formattedValue).toBe("GitHub");
  });
});

describe("changeDetail: remove and Undo", () => {
  it("restores formulas, notes, dropdowns, formats and numbers", async () => {
    const s = withDetails();
    s.api.editCell(TAB, 2, 0, { note: "work phone" });
    s.api.editCell(TAB, 2, 2, {
      value: 6,
      formula: "=2*3",
      userEnteredFormat: { textFormat: { italic: true } },
    });
    s.api.editCell(TAB, 2, 3, {
      value: true,
      dataValidation: { condition: { type: "BOOLEAN" } },
    });
    const cells = () => [0, 1, 2, 3].map((c) => s.api.cell(TAB, 2, c));
    const before = cells();
    const row = await removed(s, "Phone");
    expect(s.api.cell(TAB, 2, 0).formattedValue).toBe("GitHub");
    await s.backend.changeDetail({ type: "restoreDetail", row });
    expect(cells()).toEqual(before);
    expect(s.api.cell(TAB, 3, 0).formattedValue).toBe("GitHub");
  });

  it("does not make a restored first row look like the header", async () => {
    const s = withDetails();
    const row = await removed(s, "Email");
    await s.backend.changeDetail({ type: "restoreDetail", row });
    const insert = requestsOf(s.api).find((r) => "insertDimension" in r);
    expect(insert).toMatchObject({
      insertDimension: { inheritFromBefore: false },
    });
  });

  it("keeps the row before it sends the delete, and does not delete twice", async () => {
    const { api, backend } = withDetails();
    const log = memoryRemovedLog();
    const op: DetailOp = { type: "removeDetail", name: "Phone", id: "r1" };
    api.failOn(":batchUpdate", 503);
    expect((await rejection(backend.changeDetail(op, log))).code).toBe(
      "Offline",
    );
    expect((await log.get("r1"))?.name).toBe("Phone");
    await backend.changeDetail(op, log);
    await backend.changeDetail(op, log);
    expect(kinds(api)).toEqual(["deleteDimension", "deleteDimension"]);
    expect(api.tables().details).toHaveLength(3);
  });

  it("reads the tab again when the row moved between the reads", async () => {
    const { api, backend } = withDetails();
    const moved = [table()[0], ["New", "", ""], ...table().slice(1)];
    const plain = api.fetch;
    let done = false;
    const log = memoryRemovedLog();
    const slow: typeof fetch = async (input, init) => {
      const res = await plain(input, init);
      if (!done && String(input).includes("FORMATTED_VALUE")) {
        done = true;
        api.setTable(TAB, moved as Cell[][]);
      }
      return res;
    };
    const { SheetsBackend } = await import("./backend");
    const { clientFor } = await import("@@/test/helpers/sheets-backend");
    const racing = new SheetsBackend(clientFor(slow).client, api.spreadsheetId);
    await racing.changeDetail(
      { type: "removeDetail", name: "Phone", id: "r1" },
      log,
    );
    expect(api.tables().details?.map((r) => r[0])).toEqual([
      "Name",
      "New",
      "Email",
      "GitHub",
    ]);
    expect((await backend.load()).details).toHaveLength(3);
  });

  it("restores the text of the cells when Google sent no copy of them", async () => {
    const { api, backend } = withDetails();
    await backend.changeDetail({
      type: "restoreDetail",
      row: {
        name: "City",
        value: "007",
        after: "Email",
        offset: 1,
        twins: 1,
        rowIndex: 2,
        cells: ["City", "007", ""],
      },
    });
    expect(api.tables().details?.[2]?.slice(0, 2)).toEqual(["City", "007"]);
  });
});

describe("changeDetail: the tab", () => {
  it("creates the tab in one batch: header style, text columns, names and the change", async () => {
    const { api, backend } = setup();
    await backend.load();
    await backend.changeDetail({
      type: "setDetail",
      name: "Phone",
      value: "+48 1",
    });
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(1);
    expect(kinds(api)).toEqual([
      "addSheet",
      "repeatCell",
      "updateSheetProperties",
      "repeatCell",
      "updateCells",
    ]);
    expect(api.tables().details?.[3]).toEqual(["Phone", "+48 1"]);
    expect(api.headerStyle(TAB)).toMatchObject({ frozenRows: 1 });
    expect(api.grid(TAB).columnFormats).toEqual({
      0: { type: "TEXT" },
      1: { type: "TEXT" },
    });
    // The cached tab list was dropped.
    expect((await backend.load()).details?.[2]?.value).toBe("+48 1");
  });

  it("finds a tab added by hand after the first load, and one deleted", async () => {
    const { api, backend } = setup();
    expect((await backend.load()).details).toBeNull();
    api.setTable(TAB, table());
    expect((await backend.load()).details).toHaveLength(3);
    api.deleteSheet(TAB);
    expect((await backend.load()).details).toBeNull();
  });

  it("is not the main tab of a spreadsheet named like it", async () => {
    const { backend } = setup(seedTables(), { mainTitle: TAB });
    expect((await backend.load()).details).toBeNull();
  });
});
