import { describe, expect, it, vi } from "vitest";
import { formatNumber, isDateFormat, Styles } from "./styles";
import { parseXml } from "./xml";

const ROOT = `<styleSheet><numFmts count="1"><numFmt numFmtId="170" formatCode="dd/mm/yy"/></numFmts><fonts><font><sz val="11"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB6D7A8"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.4"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor indexed="43"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="0"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor auto="1"/></patternFill></fill></fills><borders><border/></borders><cellXfs><xf numFmtId="0" fillId="0"/><xf numFmtId="14" fillId="2"/><xf numFmtId="170" fillId="3"/><xf numFmtId="9" fillId="4"/><xf fillId="5"/><xf fillId="6"/><xf numFmtId="30"/></cellXfs></styleSheet>`;
const THEME = `<a:theme xmlns:a="a"><a:themeElements><a:clrScheme><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`;

function styles(): { s: Styles; changed: ReturnType<typeof vi.fn> } {
  const changed = vi.fn();
  return { s: new Styles(parseXml(ROOT), parseXml(THEME), changed), changed };
}

describe("Styles", () => {
  it("reads fills by value, theme and palette; none and white are no colour", () => {
    const { s } = styles();
    expect(s.fillOf(0)).toBeNull();
    expect(s.fillOf(1)).toBe("#B6D7A8");
    expect(s.fillOf(2)).toBe("#8FAADC"); // Excel's "Blue, Accent 1, Lighter 40%"
    expect(s.fillOf(3)).toBe("#FFFF99");
    expect(s.fillOf(4)).toBeNull();
    expect(s.fillOf(5)).toBeNull();
    expect(s.fillOf(99)).toBeNull();
  });

  it("gives a cell a date format once, and leaves one it has", () => {
    const { s, changed } = styles();
    expect(s.asDate(1)).toBe(1);
    expect(s.asDate(2)).toBe(2);
    expect(s.asDate(6)).toBe(6);
    expect(changed).not.toHaveBeenCalled();
    const dated = s.asDate(3);
    expect(s.formatOf(dated)).toBe("yyyy-mm-dd");
    expect(s.fillOf(dated)).toBe("#FFFF99");
    expect(changed).toHaveBeenCalled();
    changed.mockClear();
    expect(s.asDate(3)).toBe(dated);
    expect(changed).not.toHaveBeenCalled();
    expect(s.root.toString()).toContain(
      '<numFmts count="2"><numFmt numFmtId="170" formatCode="dd/mm/yy"/><numFmt numFmtId="171" formatCode="yyyy-mm-dd"/>',
    );
  });

  it("paints cells and rules, each colour stored once", () => {
    const { s } = styles();
    const a = s.withFill(0, "#d9ead3");
    expect(s.fillOf(a)).toBe("#D9EAD3");
    expect(s.withFill(0, "#D9EAD3")).toBe(a);
    const dxf = s.paint("#D9EAD3");
    expect(s.paintOf(dxf)).toBe("#D9EAD3");
    expect(s.paint("#D9EAD3")).toBe(dxf);
    expect(s.paintOf(42)).toBeNull();
    // The new list stands where the schema wants it: after cellXfs.
    expect(s.root.elements().map((e) => e.local)).toEqual([
      "numFmts",
      "fonts",
      "fills",
      "borders",
      "cellStyleXfs",
      "cellXfs",
      "dxfs",
    ]);
  });

  it("works on a file without any styles", () => {
    const s = new Styles(parseXml("<styleSheet/>"), undefined, () => {});
    expect(s.fillOf(0)).toBeNull();
    expect(s.formatOf(0)).toBe("");
    expect(s.formatOf(s.asDate(0))).toBe("yyyy-mm-dd");
    expect(s.header()).toBeGreaterThanOrEqual(0);
  });
});

describe("number formats", () => {
  it.each([
    ["yyyy-mm-dd", true],
    ["[$-409]d mmm", true],
    ["[h]:mm", true],
    ['0 "days"', false],
    ["#,##0.00", false],
    ["General", false],
    ["[Red]0", false],
    ["", false],
  ])("%s is a date: %s", (code, want) => {
    expect(isDateFormat(code)).toBe(want);
  });

  it.each<[number, string, string]>([
    [1234.5, "", "1234.5"],
    [1234.5, "#,##0.00", "1,234.50"],
    [1234.5, "0", "1235"],
    [0.256, "0.0%", "25.6%"],
    [90000, '"$"#,##0', "$90,000"],
    [90000, "[$€-2] #,##0", "€ 90,000"],
    [3, '0 "days"', "3 days"],
    [3.25, "0.0##", "3.25"],
    [46380, "dd/mm/yyyy", "2026-12-24"],
    [46380.75, "yyyy-mm-dd h:mm", "2026-12-24 18:00"],
    [0.5, "h:mm", "12:00"],
    [5, "@", "5"],
    [12345, "0.00E+00", "12345"],
    // Digits inside a bracket or after _ and * are no digit places.
    [46350.5, "[$$-409]#,##0.00", "$46,350.50"],
    [46350.5, "[$€-407]#,##0.00", "€46,350.50"],
    [46350.5, "#,##0.00 [$€-407]", "46,350.50 €"],
    [46350, "[$-409]#,##0", "46,350"],
    [46350, "[>1000]#,##0;0", "46,350"],
    [46350, "[Color10]#,##0", "46,350"],
    [46350, "[$CHE-807] #,##0", "CHE 46,350"],
    [46350, "_0#,##0", "46,350"],
    [46350, "*0#,##0", "46,350"],
  ])("%d as %j reads %j", (value, code, want) => {
    expect(formatNumber(value, code)).toBe(want);
  });
});
