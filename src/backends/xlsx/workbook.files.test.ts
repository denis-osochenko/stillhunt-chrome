// Files written by another program (exceljs): opened, changed and checked part by part.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rawEntries } from "@@/test/helpers/xlsx";
import { incompatibility } from "./compat";
import { RowMap } from "./row-map";
import { moveRows } from "./row-moves";
import type { Sheet } from "./sheet";
import { Workbook } from "./workbook";

const file = (name: string) =>
  new Uint8Array(readFileSync(`test/fixtures/excel/${name}`));

function tab(book: Workbook, name: string): Sheet {
  const found = book.tabs().find((t) => t.name === name);
  if (!found) throw new Error(`No tab ${name}`);
  return book.sheet(found);
}
const formulas = (sheet: Sheet) =>
  sheet.formulas().map((f) => [f.row, f.col, f.text]);

describe("workbook with files of another program", () => {
  it("reads texts, dates and formulas", async () => {
    const book = await Workbook.open(file("tracker.xlsx"));
    const sheet = tab(book, "Tracker");
    expect(sheet.table()[3]).toEqual([
      "Platform Engineer",
      "Initech",
      "Rejected",
      "On-site",
      "https://example.com/jobs/3",
      45981,
      45992,
      6100.5,
      73206,
    ]);
    expect(sheet.value(3, 10)).toBe("call back");
    expect(book.styles.formatCode(sheet.style(2, 6))).toBe("dd/mm/yyyy");
    expect(incompatibility(book, sheet, 5)).toBeNull();
    expect(book.pkg.dirty()).toBe(false);
  });

  it("sorts and adds a job; everything that points at the jobs follows", async () => {
    const bytes = file("tracker.xlsx");
    const book = await Workbook.open(bytes);
    const sheet = tab(book, "Tracker");
    // The blank row 6 takes the new job.
    sheet.dropRow(6);
    moveRows(book, sheet, new RowMap(5, ["new", 4, 2, 3, 5]));
    sheet.set(2, 1, "New job");
    const out = await book.save();

    const again = await Workbook.open(out);
    const moved = tab(again, "Tracker");
    expect(moved.table().map((r) => r[0])).toEqual([
      "Title",
      "New job",
      "Platform Engineer",
      "Backend Engineer",
      "Data Analyst",
      "QA Engineer",
      "Total",
    ]);
    expect(formulas(moved)).toEqual([
      [3, 9, "H3*12"],
      [4, 9, "H4*12"],
      [5, 9, "H5*12"],
      [6, 9, "H6*12"],
      [7, 8, "SUM(H2:H6)"],
    ]);
    expect(formulas(tab(again, "Stats")).map((f) => f[2])).toEqual([
      "Tracker!A3",
      "AVERAGE(Tracker!H:H)",
      'COUNTIF(Tracker!$C$2:$C$6,"Applied")',
    ]);
    const xml = again.pkg.text("/xl/worksheets/sheet1.xml") ?? "";
    expect(xml).toContain('sqref="H2:H6"');
    expect(xml).toMatch(/sqref="A3:J3".*\$B3="Initech"/);
    expect(xml).toContain('<autoFilter ref="A1:J6"/>');
    expect(xml).toMatch(/<hyperlink [^>]*ref="E3"/);
    expect(again.pkg.text("/xl/workbook.xml")).toMatch(/Tracker'?!\$H\$3</);
    expect(again.pkg.text("/xl/comments1.xml")).toContain('ref="B3"');

    const before = new Map(rawEntries(bytes).map((e) => [e.name, e.data]));
    const same = rawEntries(out)
      .filter((e) => Buffer.from(before.get(e.name) ?? []).equals(e.data))
      .map((e) => e.name);
    expect(same).toEqual(
      expect.arrayContaining([
        "xl/media/image1.png",
        "xl/drawings/drawing1.xml",
        "xl/theme/theme1.xml",
        "xl/worksheets/sheet2.xml",
        "docProps/core.xml",
      ]),
    );
  });

  it("reads a file that counts days from 1904", async () => {
    const book = await Workbook.open(file("applications-1904.xlsx"));
    const day = tab(book, "Applications").value(2, 3);
    expect(Number(day) + book.dateOffset).toBe(46001);
  });
});
