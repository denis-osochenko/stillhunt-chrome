import { describe, expect, it } from "vitest";
import { totalsBelow } from "./totals";
import { Worksheet } from "./worksheet";

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
const sheet = (rows: string): Worksheet =>
  new Worksheet(`<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`);
/** A cell with a formula and the value it shows. */
const f = (ref: string, formula: string, v = ""): string =>
  `<c r="${ref}" t="str"><f>${formula}</f><v>${v}</v></c>`;
const jobs = `<row r="1"/><row r="2"><c r="A2"><v>1</v></c></row><row r="3"><c r="A3"><v>2</v></c></row>`;

describe("totalsBelow", () => {
  it("finds a sum of the jobs below a blank row", () => {
    const rows = `${jobs}<row r="5">${f("A5", "SUM(A2:A3)", "3")}</row>`;
    expect(totalsBelow(sheet(rows), 3, "Tracker")).toBe(true);
  });

  it("does not take formulas filled down for the next jobs, showing nothing, for totals", () => {
    // Each reads the rows above it too, but no blank row parts them from the jobs.
    const rows = `${jobs}<row r="4">${f("B4", "SUM($A$2:A4)")}</row><row r="5">${f("B5", "SUM($A$2:A5)")}</row>`;
    expect(totalsBelow(sheet(rows), 3, "Tracker")).toBe(false);
  });
});
