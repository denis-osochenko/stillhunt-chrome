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
  });

  it("tablesFromBatchGet returns the My details tab as details, but never the main tab", () => {
    const details = { range: "'My details'!A1:Z9", values: [["Name"]] };
    const main = { range: "Tracker!A1:B2", values: [["Company"]] };
    expect(tablesFromBatchGet({ valueRanges: [main, details] })).toEqual({
      main: [["Company"]],
      details: [["Name"]],
    });
    expect(
      tablesFromBatchGet({ valueRanges: [main, { range: details.range }] }),
    ).toEqual({ main: [["Company"]], details: [] });
    expect(tablesFromBatchGet({ valueRanges: [details] })).toEqual({
      main: [["Name"]],
    });
  });
});
