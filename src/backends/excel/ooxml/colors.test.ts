import { describe, expect, it } from "vitest";
import { resolveColor, themeColors, tinted } from "./colors";
import { parseXml } from "./xml";

const THEME = themeColors(
  parseXml(
    `<a:theme><a:themeElements><a:clrScheme><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent6><a:srgbClr val="70AD47"/></a:accent6></a:clrScheme></a:themeElements></a:theme>`,
  ),
);
const color = (attrs: string, palette: string[] | null = null) =>
  resolveColor(parseXml(`<fgColor ${attrs}/>`), THEME, palette);

describe("resolveColor", () => {
  it.each([
    [`rgb="FFFFF2CC"`, "#FFF2CC"],
    [`rgb="00d9ead3"`, "#D9EAD3"], // the alpha is not used
    [`rgb="B6D7A8"`, "#B6D7A8"],
    [`theme="0"`, "#FFFFFF"], // lt1 comes first
    [`theme="1"`, "#000000"],
    [`theme="2"`, "#E7E6E6"],
    [`theme="3"`, "#44546A"],
    [`theme="4"`, "#4472C4"],
    [`theme="9"`, "#70AD47"],
    [`indexed="13"`, "#FFFF00"],
    [`indexed="5"`, "#FFFF00"],
    [`indexed="42"`, "#CCFFCC"],
    [`theme="0" tint="-0.5"`, "#808080"],
    [`theme="1" tint="0.5"`, "#808080"],
  ])("%s is %s", (attrs, hex) => {
    expect(color(attrs)).toBe(hex);
  });

  it("uses the workbook's own palette first", () => {
    expect(color(`indexed="0"`, ["00123456"])).toBe("#123456");
    expect(color(`indexed="8"`, ["00123456"])).toBe("#000000");
  });

  it("knows no colour for automatic, an unknown index or a missing theme", () => {
    expect(color(`auto="1"`)).toBeNull();
    expect(color(`indexed="64"`)).toBeNull();
    expect(resolveColor(undefined, THEME, null)).toBeNull();
    expect(
      resolveColor(parseXml(`<c theme="4"/>`), themeColors(undefined), null),
    ).toBeNull();
  });

  it("tints as Excel does: Accent 1 lighter 80% and darker 25%", () => {
    // Excel shows D9E1F2 and 305496; its own arithmetic differs by one step at most.
    const near = (a: string, b: string): boolean =>
      [0, 2, 4].every(
        (i) =>
          Math.abs(
            parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16),
          ) <= 2,
      );
    expect(near(tinted("4472C4", 0.7999816888943144), "D9E1F2")).toBe(true);
    expect(near(tinted("4472C4", -0.249977111117893), "305496")).toBe(true);
  });
});
