import { describe, expect, it, vi } from "vitest";
import { EMPTY_STYLES, Styles } from "./styles";
import { parseXml } from "./xml";

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
const THEME = ["FFFFFF", "000000", "EEECE1", "1F497D", "4F81BD"];
const book = (inner: string): Styles =>
  new Styles(`<styleSheet ${NS}>${inner}</styleSheet>`, THEME);
const solid = (color: string): string =>
  `<fill><patternFill patternType="solid"><fgColor ${color}/></patternFill></fill>`;

const SAMPLE = `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy&quot;x&quot;"/></numFmts><fonts count="1"><font><sz val="10"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid(`rgb="FFFFFFFF"`)}${solid(`theme="4"`)}<fill><gradientFill/></fill></fills><borders count="1"><border/></borders><cellXfs count="6"><xf numFmtId="0"/><xf numFmtId="164" fillId="1"/><xf numFmtId="14" fillId="2"/><xf numFmtId="3" fillId="3"><alignment horizontal="right"/></xf><xf fillId="4"/><xf numFmtId="999"/></cellXfs>`;

describe("reading styles", () => {
  it("gives the format of a style, own, built in or unknown", () => {
    const s = book(SAMPLE);
    expect([0, 1, 2, 3, 5, 77].map((i) => s.numberFormat(i))).toEqual([
      "General",
      `yyyy"x"`,
      "m/d/yyyy",
      "#,##0",
      "General",
      "General",
    ]);
  });

  it("gives solid fills only, and white is no colour", () => {
    const s = book(SAMPLE);
    expect([0, 1, 2, 3, 4, 77].map((i) => s.fillColor(i))).toEqual([
      null,
      null,
      null,
      "#4F81BD",
      null,
      null,
    ]);
  });

  it("uses the workbook's palette", () => {
    const s = book(
      `<fills count="1">${solid(`indexed="0"`)}</fills><cellXfs count="1"><xf fillId="0"/></cellXfs><colors><indexedColors><rgbColor rgb="00ABCDEF"/></indexedColors></colors>`,
    );
    expect(s.fillColor(0)).toBe("#ABCDEF");
  });
});

describe("adding styles", () => {
  it("puts a number format on top of a style once and keeps the rest of it", () => {
    const s = book(SAMPLE);
    const added = s.withNumberFormat(3, "yyyy-mm-dd");
    expect(added).toBe(6);
    expect(s.withNumberFormat(3, "yyyy-mm-dd")).toBe(6);
    expect(s.numberFormat(6)).toBe("yyyy-mm-dd");
    expect(s.fillColor(6)).toBe("#4F81BD");
    const xf = parseXml(s.text).child("cellXfs")?.children[6];
    expect(xf?.child("alignment")).toBeDefined();
    expect(xf?.attr("applyNumberFormat")).toBe("1");
    expect(s.withNumberFormat(6, "yyyy-mm-dd")).toBe(6);
    // A second instance over the same text finds the entries instead of adding them.
    const again = new Styles(s.text, THEME);
    expect(again.withNumberFormat(3, "yyyy-mm-dd")).toBe(6);
    expect(again.text).toBe(s.text);
  });

  it.each<[string, (s: Styles) => number]>([
    ["on top of a style", (s) => s.withNumberFormat(0, "0.000")],
    [
      "for a copied look",
      (s) =>
        s.stylesLike([{ ...s.describe(0), num: { code: "0.000" } }])[0] ?? 0,
    ],
  ])("numbers a new format above those in use, %s", (_, add) => {
    // A count of the formats would give 165 again.
    const s = book(
      `<numFmts count="1"><numFmt numFmtId="165" formatCode="0.0"/></numFmts><cellXfs count="1"><xf numFmtId="165"/></cellXfs>`,
    );
    const style = add(s);
    const ids = parseXml(s.text)
      .child("numFmts")
      ?.children.map((c) => c.attr("numFmtId"));
    expect(ids).toEqual(["165", "166"]);
    expect([s.numberFormat(0), s.numberFormat(style)]).toEqual([
      "0.0",
      "0.000",
    ]);
  });

  it("makes missing blocks at their place, with the prefix of the part", () => {
    const s = new Styles(
      `<x:styleSheet xmlns:x="a"><x:cellXfs count="1"><x:xf numFmtId="0"><x:alignment wrapText="1"/></x:xf></x:cellXfs><x:extLst/></x:styleSheet>`,
      THEME,
    );
    expect(s.dxf("#B6D7A8")).toBe(0);
    s.withNumberFormat(0, "yyyy-mm-dd");
    const root = parseXml(s.text);
    expect(root.children.map((c) => c.qname)).toEqual([
      "x:numFmts",
      "x:cellXfs",
      "x:dxfs",
      "x:extLst",
    ]);
    expect(s.text).toContain("<x:alignment");
    expect(s.text).not.toMatch(/<(?!x:|\/x:)/);
  });

  it("reuses an equal conditional format and reads its colour back", () => {
    const s = new Styles(EMPTY_STYLES, THEME);
    expect(s.dxf("#FFF2CC")).toBe(0);
    expect(s.dxf("#E8EAED")).toBe(1);
    expect(s.dxf("#FFF2CC")).toBe(0);
    expect([s.dxfColor(0), s.dxfColor(1), s.dxfColor(2)]).toEqual([
      "#FFF2CC",
      "#E8EAED",
      null,
    ]);
  });

  it("reads the colour of conditional formats as Excel and Google write them", () => {
    const s = book(
      `<dxfs count="2"><dxf><fill><patternFill><bgColor rgb="FFD9EAD3"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAD3"/></patternFill></fill></dxf></dxfs>`,
    );
    expect([s.dxfColor(0), s.dxfColor(1)]).toEqual(["#D9EAD3", "#D9EAD3"]);
  });

  it("makes the header style and a filled one, each once", () => {
    const s = new Styles(EMPTY_STYLES, THEME);
    const header = s.headerStyle("#F1F3F4");
    expect(s.headerStyle("#F1F3F4")).toBe(header);
    expect(s.fillColor(header)).toBe("#F1F3F4");
    const filled = s.withFill(0, "#B6D7A8");
    expect(s.fillColor(filled)).toBe("#B6D7A8");
    const root = parseXml(s.text);
    for (const block of root.children)
      if (block.attr("count") !== undefined)
        expect(Number(block.attr("count"))).toBe(block.children.length);
  });
});

describe("a style by its look", () => {
  const like = (s: Styles, ...styles: number[]): number[] =>
    s.stylesLike(styles.map((i) => book(SAMPLE).describe(i)));

  it("is found again, and made where it is not", () => {
    expect(like(book(SAMPLE), 0, 1, 2, 3, 4)).toEqual([0, 1, 2, 3, 4]);
    const to = new Styles(EMPTY_STYLES, THEME);
    const made = like(to, 1, 3, 1);
    expect(made[2]).toBe(made[0]);
    expect(made.map((i) => to.numberFormat(i))).toEqual([
      `yyyy"x"`,
      "#,##0",
      `yyyy"x"`,
    ]);
    expect(to.fillColor(made[1] as number)).toBe("#4F81BD");
    expect(like(to, 3)).toEqual([made[1]]);
  });

  it("describes each style of the file once, however many are wanted", () => {
    const s = book(SAMPLE);
    const wanted = [1, 2, 3].map((i) => book(SAMPLE).describe(i));
    const spy = vi.spyOn(s, "describe");
    s.stylesLike(wanted);
    expect(spy).toHaveBeenCalledTimes(6);
    spy.mockRestore();
  });

  it("takes a number that points at no format for General", () => {
    expect(book(SAMPLE).describe(5).num).toEqual({ code: "General" });
  });
});
