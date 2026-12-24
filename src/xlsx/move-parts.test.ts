import { describe, expect, it } from "vitest";
import { mapFormula } from "./move-parts";

const ctx = {
  main: "Tracker",
  sheets: ["Tracker", "Stats"],
  map: { inserted: true, order: null, jobEnd: 4 },
};

describe("mapFormula", () => {
  it.each([
    ["SUM(Tracker!C2:C4)+tracker!$A$3", "SUM(Tracker!C2:C5)+tracker!$A$4"],
    ["SUM(C2:C4)+Stats!C2", "SUM(C2:C4)+Stats!C2"],
    ["COUNTA(Tracker!A:A)", "COUNTA(Tracker!A:A)"],
  ])("from another tab, %s becomes %s", (before, after) => {
    expect(mapFormula(before, { home: "Stats" }, ctx)).toEqual({ text: after });
  });

  it("takes a reference without a sheet as its own tab's", () => {
    expect(mapFormula("A3+Stats!A3", { home: "Tracker" }, ctx)).toEqual({
      text: "A4+Stats!A3",
    });
  });

  it.each([
    ["$A$3+B7", "$A$4+B7"],
    ["COUNTIF($A$2:$A2,A2)", "COUNTIF($A$2:$A2,A2)"],
  ])(
    "in a rule of the tab, %s moves only what is absolute",
    (before, after) => {
      expect(mapFormula(before, { home: "Tracker", rule: true }, ctx)).toEqual({
        text: after,
      });
    },
  );

  it("refuses a rule mixing a fixed row inside the jobs with a relative one", () => {
    expect(
      mapFormula("SUM($A$3:A5)", { home: "Tracker", rule: true }, ctx),
    ).toEqual({ problem: "partial" });
  });
});

describe("mapFormula and a rule's fixed row beside a relative one", () => {
  const rule = { home: "Tracker", rule: true as const };

  it.each([
    ["SUM($A2:$A$4)", "SUM($A2:$A$5)"],
    ["SUM($A2:$A$1000)", "SUM($A2:$A$1001)"],
    ["SUM($A$4:$A10)", "SUM($A$5:$A10)"],
    ["SUM($A$2:$A2)", "SUM($A$2:$A2)"],
    ["SUM($A$1:$A2)", "SUM($A$1:$A2)"],
    ["SUM($A5:$A$2)", "SUM($A5:$A$2)"],
  ])("on an insert, %s becomes %s", (before, after) => {
    expect(mapFormula(before, rule, ctx)).toEqual({ text: after });
  });

  it("grows the end over a single job but not the start", () => {
    const one = { ...ctx, map: { ...ctx.map, jobEnd: 2 } };
    expect(mapFormula("SUM($A2:$A$2)+SUM($A$2:$A2)", rule, one)).toEqual({
      text: "SUM($A2:$A$3)+SUM($A$2:$A2)",
    });
  });

  it("leaves it on a sort", () => {
    const sort = { ...ctx, map: { ...ctx.map, inserted: false } };
    expect(mapFormula("SUM($A2:$A$4)", rule, sort)).toEqual({
      text: "SUM($A2:$A$4)",
    });
  });
});
