import { describe, expect, it } from "vitest";
import { applyTint, colorHex, themeColors } from "./colors";
import { parseXml } from "./xml";

const color = (attrs: string) => parseXml(`<c ${attrs}/>`).root;
const THEME = themeColors(
  parseXml(
    '<a:theme xmlns:a="u"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="4472c4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
  ).root,
);

describe("workbook colours", () => {
  it("reads rgb, theme and indexed colours", () => {
    expect(colorHex(color('rgb="FFb6d7a8"'), THEME)).toBe("#B6D7A8");
    expect(colorHex(color('theme="0"'), THEME)).toBe("#FFFFFF");
    expect(colorHex(color('theme="1"'), THEME)).toBe("#000000");
    expect(colorHex(color('theme="4"'), THEME)).toBe("#4472C4");
    expect(colorHex(color('indexed="13"'), THEME)).toBe("#FFFF00");
  });

  it("gives null for a colour that cannot be told", () => {
    expect(colorHex(undefined, THEME)).toBeNull();
    expect(colorHex(color('indexed="64"'), THEME)).toBeNull();
    expect(colorHex(color('theme="9"'), THEME)).toBeNull();
    expect(colorHex(color('auto="1"'), THEME)).toBeNull();
    expect(themeColors(undefined)[4]).toBe("");
  });

  it("lightens and darkens by the tint as Excel does", () => {
    // Accent 1 of the Office theme, "Lighter 60%" and "Darker 25%".
    expect(colorHex(color('theme="4" tint="0.5999938962981048"'), THEME)).toBe(
      "#B4C7E7",
    );
    expect(applyTint("4472C4", -0.249977111117893)).toBe("2F5597");
    expect(applyTint("FFFFFF", -0.5)).toBe("808080");
    expect(applyTint("70AD47", 0)).toBe("70AD47");
  });
});
