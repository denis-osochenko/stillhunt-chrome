import { describe, expect, it } from "vitest";
import { rawBook } from "@@/test/helpers/workbook";
import { rawEntries } from "@@/test/helpers/xlsx";
import { PackageError } from "./package";
import { sameName, Workbook } from "./workbook";

describe("workbook", () => {
  it("lists the tabs in order", async () => {
    const book = await Workbook.open(
      rawBook({ sheets: [{ name: "Jobs & more" }, { name: "B" }] }),
    );
    expect(book.tabs().map((t) => [t.name, t.isWorksheet])).toEqual([
      ["Jobs & more", true],
      ["B", true],
    ]);
    expect(sameName("jobs", "JOBS")).toBe(true);
  });

  it("knows the 1904 date system", async () => {
    const of = async (workbook: string) =>
      (await Workbook.open(rawBook({ sheets: [{ name: "A" }], workbook })))
        .dateOffset;
    expect(await of('<workbookPr date1904="1"/>')).toBe(1462);
    expect(await of('<workbookPr date1904="0"/>')).toBe(0);
    expect(await of("")).toBe(0);
  });

  it("creates a workbook that opens again, with frozen headers", async () => {
    const book = Workbook.create();
    book.addSheet("Tracker").set(1, 1, "Title");
    const statuses = book.addSheet("A & B");
    statuses.set(2, 1, "x");
    book.addSheetName("_xlnm._FilterDatabase", statuses, "'A & B'!$A$1:$B$2");
    const again = await Workbook.open(await book.save());
    expect(again.tabs().map((t) => t.name)).toEqual(["Tracker", "A & B"]);
    const [first, second] = again.tabs();
    expect(first && again.sheet(first).table()).toEqual([["Title"]]);
    expect(second && again.sheet(second).value(2, 1)).toBe("x");
    const text = again.pkg.text("/xl/workbook.xml") ?? "";
    expect(text).toContain('localSheetId="1"');
    expect(text).toContain('fullCalcOnLoad="1"');
    expect(again.pkg.text("/xl/worksheets/sheet1.xml")).toContain(
      'state="frozen"',
    );
  });

  it("copies every part nobody changed byte for byte", async () => {
    const bytes = rawBook({
      sheets: [
        { name: "A", rows: [["x"]] },
        { name: "B", rows: [["y"]] },
      ],
      parts: { "xl/media/odd.xml": ["not < really xml", "image/x-odd"] },
    });
    const book = await Workbook.open(bytes);
    const [tab] = book.tabs();
    if (tab) book.sheet(tab).set(1, 1, "changed");
    const before = new Map(rawEntries(bytes).map((e) => [e.name, e.data]));
    const after = new Map(
      rawEntries(await book.save()).map((e) => [e.name, e.data]),
    );
    for (const name of ["xl/worksheets/sheet2.xml", "xl/media/odd.xml"])
      expect(after.get(name)).toEqual(before.get(name));
    expect(after.get("xl/worksheets/sheet1.xml")).not.toEqual(
      before.get("xl/worksheets/sheet1.xml"),
    );
  });

  it("drops the calculation chain with its link", async () => {
    const book = await Workbook.open(
      rawBook({
        sheets: [{ name: "A" }],
        parts: { "xl/calcChain.xml": ["<calcChain/>", "x/calcChain+xml"] },
      }),
    );
    book.dropCalcChain();
    expect(book.pkg.has("/xl/calcChain.xml")).toBe(false);
    expect(book.pkg.text("/xl/_rels/workbook.xml.rels")).not.toContain(
      "calcChain",
    );
  });

  it("refuses a Strict Open XML workbook, whose parts ours would not fit", async () => {
    const bytes = rawBook({
      sheets: [{ name: "A" }],
      workbook:
        '<workbookPr xmlns:s="http://purl.oclc.org/ooxml/spreadsheetml/main"/>',
    });
    await expect(Workbook.open(bytes)).resolves.toBeDefined(); // only the root counts
    const strict = rawBook({ sheets: [{ name: "A" }], strict: true });
    await expect(Workbook.open(strict)).rejects.toThrow(PackageError);
  });

  it("refuses bytes that are no workbook", async () => {
    await expect(
      Workbook.open(new TextEncoder().encode("Title,Company")),
    ).rejects.toBeInstanceOf(PackageError);
  });
});
