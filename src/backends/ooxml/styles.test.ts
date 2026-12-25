import { describe, expect, it } from "vitest";
import { EMPTY_STYLES, Styles } from "./styles";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const sheet = (color: string, colors = "") =>
  `<styleSheet xmlns="${NS}"><fills count="2"><fill/><fill><patternFill patternType="solid">${color}</patternFill></fill></fills><cellXfs count="2"><xf fillId="0"/><xf fillId="1"/></cellXfs>${colors}</styleSheet>`;
const theme = `<a:theme xmlns:a="x"><a:themeElements><a:clrScheme name="t"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`;

describe("styles", () => {
  it.each([
    ["rgb", '<fgColor rgb="FFB6D7A8"/>', "#B6D7A8"],
    ["a theme colour", '<fgColor theme="4"/>', "#4472C4"],
    ["a lighter tint", '<fgColor theme="4" tint="0.5"/>', "#A2B9E2"],
    ["a darker tint", '<fgColor theme="3" tint="-0.5"/>', "#222A35"],
    ["indexed", '<fgColor indexed="10"/>', "#FF0000"],
    ["white", '<fgColor rgb="FFFFFFFF"/>', null],
    ["no colour", "", null],
  ])("reads a fill given as %s", (_, color, expected) => {
    const styles = new Styles(sheet(color), theme);
    expect(styles.fill(1)).toBe(expected);
    expect(styles.fill(0)).toBeNull();
    expect(styles.fill(9)).toBeNull();
  });

  it("uses the workbook's own palette", () => {
    const colors =
      '<colors><indexedColors><rgbColor rgb="00123456"/></indexedColors></colors>';
    const styles = new Styles(sheet('<fgColor indexed="0"/>', colors));
    expect(styles.fill(1)).toBe("#123456");
  });

  it("derives one date format per source format", () => {
    const styles = new Styles(EMPTY_STYLES);
    const made = styles.dateStyle(0);
    expect(styles.dateStyle(0)).toBe(made);
    expect(styles.numberFormat(made)).toBe("yyyy-mm-dd");
    expect(styles.dateStyle(made)).toBe(made);
    const again = new Styles(styles.toXml());
    expect(again.dateStyle(0)).toBe(made);
    expect(again.toXml().match(/<numFmt /g)).toHaveLength(1);
  });

  it("reuses an equal dxf, fill and header style", () => {
    const styles = new Styles(EMPTY_STYLES);
    const green = styles.dxf("#B6D7A8");
    expect(styles.dxf("#b6d7a8")).toBe(green);
    expect(styles.dxf("#FFF2CC")).toBe(green + 1);
    expect(styles.dxfFill(green)).toBe("#B6D7A8");
    const xf = styles.fillStyle("#B6D7A8");
    expect(styles.fillStyle("#B6D7A8")).toBe(xf);
    expect(styles.fill(xf)).toBe("#B6D7A8");
    const header = styles.headerStyle();
    expect(styles.headerStyle()).toBe(header);
    expect(styles.fill(header)).toBe("#F1F3F4");
    expect(styles.dirty).toBe(true);
  });
});
