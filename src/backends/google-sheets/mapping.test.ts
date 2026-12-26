import { describe, expect, it } from "vitest";
import { pickMainSheet, tablesFromBatchGet } from "./mapping";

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
    expect(
      tablesFromBatchGet({
        valueRanges: [
          { range: "Tracker!A1" },
          { range: "'my DETAILS'!A1:B2", values: [["Name", "Value"]] },
        ],
      }),
    ).toEqual({ main: [], details: [["Name", "Value"]] });
  });
});
