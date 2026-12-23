import { describe, expect, it } from "vitest";
import { emptyStylesRoot, Styles, themeColours } from "./styles";
import { parseXml, serializeXml } from "./xml";

const styles = (inner: string, theme: string[] = []) =>
  new Styles(parseXml(`<styleSheet>${inner}</styleSheet>`).root, theme);

const fill = (colour: string) =>
  `<fills><fill><patternFill patternType="solid">${colour}</patternFill></fill></fills><cellXfs><xf fillId="0"/></cellXfs>`;

describe("Styles", () => {
  it.each([
    ['<fgColor rgb="FFB6D7A8"/>', "#B6D7A8"],
    ['<fgColor theme="1"/>', "#000000"],
    // Excel's "Accent 1, lighter 60%" (B4C6E7), within its rounding.
    ['<fgColor theme="4" tint="0.5999938962981048"/>', "#B4C7E7"],
    ['<fgColor indexed="10"/>', "#FF0000"],
    ['<fgColor rgb="FFFFFFFF"/>', null],
  ])("reads the fill %s", (colour, expected) => {
    const theme = themeColours(
      parseXml(
        '<theme><themeElements><clrScheme><dk1><sysClr lastClr="000000"/></dk1><lt1><sysClr lastClr="FFFFFF"/></lt1><dk2><srgbClr val="1F497D"/></dk2><lt2><srgbClr val="EEECE1"/></lt2><accent1><srgbClr val="4472C4"/></accent1></clrScheme></themeElements></theme>',
      ).root,
    );
    expect(styles(fill(colour), theme).fillOf(0)).toBe(expected);
  });

  it("knows built-in and custom date formats", () => {
    const s = styles(
      '<numFmts><numFmt numFmtId="170" formatCode="dd.mm.yyyy"/></numFmts><cellXfs><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="2"/></cellXfs>',
    );
    expect([0, 1, 2].map((i) => s.isDate(i))).toEqual([true, true, false]);
  });

  it("derives a style once per look, keeping the rest of it", () => {
    const s = new Styles(emptyStylesRoot());
    const bold = s.derive(0, { bold: true, fill: "#F1F3F4" });
    expect(s.derive(0, { bold: true, fill: "#F1F3F4" })).toBe(bold);
    expect(s.fillOf(bold)).toBe("#F1F3F4");
    const dated = s.derive(bold, { date: true, bottomBorder: true });
    expect(s.isDate(dated)).toBe(true);
    expect(s.fillOf(dated)).toBe("#F1F3F4");
    expect(s.changed).toBe(true);
    const xml = serializeXml({ prolog: "", root: s.root });
    expect(xml).toContain('<numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>');
    expect(xml.indexOf("<numFmts")).toBeLessThan(xml.indexOf("<fonts"));
  });

  it("adds a differential format once per colour, in a sheet without any", () => {
    const s = styles("<cellXfs/><cellStyles/>");
    const id = s.dxf("#B6D7A8");
    expect(s.dxf("#B6D7A8")).toBe(id);
    expect(s.dxfFill(id)).toBe("#B6D7A8");
    expect(s.dxf("#FFF2CC")).toBe(id + 1);
  });
});
