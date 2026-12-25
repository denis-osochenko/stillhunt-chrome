import { describe, expect, it } from "vitest";
import { rawBook } from "@@/test/helpers/workbook";
import { Workbook } from "./workbook";

const STYLES = `<numFmts count="1"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/></numFmts>
<fonts count="1"><font><sz val="10"/><name val="Arial"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4CCCC"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="164" fontId="0" fillId="2" borderId="0" applyFill="1"><alignment wrapText="1"/></xf><xf numFmtId="14"/><xf numFmtId="4" fillId="1"><alignment horizontal="right"/></xf></cellXfs>
<dxfs count="1"><dxf><font><b/></font><fill><patternFill><bgColor rgb="FFD9EAD3"/></patternFill></fill></dxf></dxfs>`;

const open = async () =>
  (await Workbook.open(rawBook({ sheets: [{ name: "A" }], styles: STYLES })))
    .styles;

describe("styles", () => {
  it("reads formats and solid fills", async () => {
    const s = await open();
    expect([0, 1, 2, 3].map((i) => s.formatCode(i))).toEqual([
      "General",
      "dd.mm.yyyy",
      "yyyy-mm-dd",
      "#,##0.00",
    ]);
    expect([0, 1, 2, 3].map((i) => s.isDate(i))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect([0, 1, 3, 99].map((i) => s.fill(i))).toEqual([
      null,
      "#F4CCCC",
      null,
      null,
    ]);
  });

  it("keeps a date style and derives one from any other, once", async () => {
    const s = await open();
    expect(s.asDate(1)).toBe(1);
    const date = s.asDate(3);
    expect(date).toBe(4);
    expect(s.asDate(3)).toBe(date);
    expect(s.formatCode(date)).toBe("yyyy-mm-dd");
    expect(s.formatCode(3)).toBe("#,##0.00");
  });

  it("fills a style and keeps the rest of it", async () => {
    const s = await open();
    expect(s.asFilled(1, "#F4CCCC")).toBe(1);
    const filled = s.asFilled(1, "#D9EAD3");
    expect(s.fill(filled)).toBe("#D9EAD3");
    expect(s.formatCode(filled)).toBe("dd.mm.yyyy");
    expect(s.fill(1)).toBe("#F4CCCC");
  });

  it("makes one header style and reuses a rule colour that is only a fill", async () => {
    const s = await open();
    expect(s.header()).toBe(s.header());
    expect(s.fill(s.header())).toBe("#F1F3F4");
    expect(s.ruleFillOf(0)).toBe("#D9EAD3");
    // The file's own rule style is also bold: not ours to share.
    const green = s.ruleFill("#D9EAD3");
    expect(green).toBe(1);
    expect(s.ruleFill("#D9EAD3")).toBe(green);
    expect(s.ruleFill("#FFF2CC")).toBe(2);
    expect(s.ruleFillOf(9)).toBeNull();
  });

  it("makes the header bold once when the file's own font is", async () => {
    const book = await Workbook.open(
      rawBook({
        sheets: [{ name: "A" }],
        styles:
          '<fonts count="1"><font><b/><sz val="11"/></font></fonts><cellXfs count="1"><xf/></cellXfs>',
      }),
    );
    book.styles.header();
    expect(book.pkg.text("/xl/styles.xml")).toContain(
      '<font><b/><sz val="11"/></font></fonts>',
    );
    expect(book.pkg.text("/xl/styles.xml")).not.toContain("<b/><b/>");
  });

  it("gives a workbook without styles a complete styles part", async () => {
    const book = await Workbook.open(rawBook({ sheets: [{ name: "A" }] }));
    expect(book.styles.formatCode(book.styles.asDate(0))).toBe("yyyy-mm-dd");
    const again = await Workbook.open(await book.save());
    expect(again.styles.isDate(1)).toBe(true);
  });
});
