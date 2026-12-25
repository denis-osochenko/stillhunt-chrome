import { describe, expect, it } from "vitest";
import { rawBook } from "@@/test/helpers/workbook";
import { retargetLink } from "./links";
import { Workbook } from "./workbook";

const open = async () => {
  const book = await Workbook.open(
    rawBook({
      sheets: [
        {
          name: "A",
          after:
            '<hyperlinks><hyperlink ref="A2" r:id="rId1"/><hyperlink ref="A3:A4" r:id="rId1"/></hyperlinks>',
          rels: [["hyperlink", "/old"]],
        },
      ],
    }),
  );
  const [tab] = book.tabs();
  if (!tab) throw new Error("no tab");
  return {
    book,
    sheet: book.sheet(tab),
    xml: () => book.pkg.text("/xl/worksheets/sheet1.xml") ?? "",
  };
};

describe("links retargetLink", () => {
  it("points a cell's link at the new address", async () => {
    const { book, sheet, xml } = await open();
    retargetLink(book, sheet, 2, 1, "https://example.com/new?a=1&b=2", {
      isLink: true,
    });
    expect(xml()).toContain('<hyperlink ref="A2" r:id="rId2"/>');
    const rel = book.pkg.rels(sheet.part).find((r) => r.id === "rId2");
    expect(rel).toMatchObject({
      type: "hyperlink",
      external: true,
      target: "https://example.com/new?a=1&b=2",
    });
  });

  it.each([
    ["the cell is emptied", "", {}],
    ["a Link is no address any more", "x", { isLink: true }],
    ["the text was the address", "x", { before: "https://example.com/a" }],
  ])("removes the link when %s", async (_, text, was) => {
    const { book, sheet, xml } = await open();
    retargetLink(book, sheet, 2, 1, text, was);
    expect(xml()).not.toContain('ref="A2"');
    expect(xml()).toContain('ref="A3:A4"');
  });

  it("keeps the link behind another text", async () => {
    const { book, sheet } = await open();
    retargetLink(book, sheet, 2, 1, "Senior Engineer", { before: "Engineer" });
    expect(book.pkg.dirty()).toBe(false);
  });

  it("leaves other cells and links over several cells alone", async () => {
    const { book, sheet } = await open();
    retargetLink(book, sheet, 3, 1, "");
    retargetLink(book, sheet, 9, 1, "");
    expect(book.pkg.dirty()).toBe(false);
  });
});
