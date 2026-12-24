import { describe, expect, it } from "vitest";
import { applyTint, resolveColour, themeColors } from "./colour";
import { parseXml } from "./xml";

const colour = (attrs: string) =>
  resolveColour(parseXml(`<c ${attrs}/>`).root, themeColors(undefined));

describe("colour", () => {
  it("resolves rgb, theme, tint and indexed colours", () => {
    expect(colour('rgb="FF112233"')).toBe("#112233");
    expect(colour('theme="4"')).toBe("#4472C4");
    expect(colour('theme="9" tint="0.79998168889431442"')).toBe("#E2F0D9");
    expect(colour('indexed="2"')).toBe("#FF0000");
    expect(colour('indexed="64"')).toBeNull();
    expect(colour('auto="1"')).toBeNull();
    expect(resolveColour(undefined, [])).toBeNull();
  });

  it("darkens with a negative tint", () => {
    expect(applyTint("FFFFFF", -0.5)).toBe("808080");
    expect(applyTint("4472C4", -0.25)).toBe("2F5597");
  });

  it("reads the theme's scheme, falling back to Office's", () => {
    const theme = parseXml(
      '<a:theme xmlns:a="urn:a"><a:themeElements><a:clrScheme><a:dk1><a:sysClr lastClr="101010"/></a:dk1><a:accent1><a:srgbClr val="abcdef"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
    );
    const colours = themeColors(theme);
    expect([colours[1], colours[4], colours[0]]).toEqual([
      "101010",
      "ABCDEF",
      "FFFFFF",
    ]);
  });
});
