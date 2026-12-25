import { describe, expect, it } from "vitest";
import { colorHex, customPalette, withTint } from "./colors";
import { parseXml } from "./xml";

const color = (attrs: string) => parseXml(`<fgColor ${attrs}/>`).root;
const theme = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4"];

describe("colors", () => {
  it("reads direct, theme and palette colours", () => {
    expect(colorHex(color('rgb="FFf4cccc"'), [], [])).toBe("F4CCCC");
    expect(colorHex(color('theme="4"'), theme, [])).toBe("4472C4");
    expect(colorHex(color('indexed="10"'), [], [])).toBe("FF0000");
    expect(colorHex(color('indexed="2"'), [], [])).toBe("FF0000");
    expect(colorHex(color('indexed="63"'), [], [])).toBe("333333");
  });

  it("names no colour for automatic, unknown and missing ones", () => {
    expect(colorHex(color('indexed="64"'), [], [])).toBeNull();
    expect(colorHex(color('auto="1"'), [], [])).toBeNull();
    expect(colorHex(color('theme="4"'), [], [])).toBeNull();
    expect(colorHex(undefined, [], [])).toBeNull();
  });

  it("tints as Excel does", () => {
    // Excel shows "Blue, Accent 1, Lighter 80%" and "Darker 25%" as these.
    expect(withTint("4472C4", 0.7999816888943144)).toBe("DAE3F3");
    expect(withTint("4472C4", -0.249977111117893)).toBe("2F5597");
    expect(withTint("FFFFFF", -0.5)).toBe("808080");
    expect(withTint("123456", 0)).toBe("123456");
  });

  it("prefers the workbook's own palette", () => {
    const styles = parseXml(
      '<styleSheet><colors><indexedColors><rgbColor rgb="00ABCDEF"/></indexedColors></colors></styleSheet>',
    ).root;
    expect(colorHex(color('indexed="0"'), [], customPalette(styles))).toBe(
      "ABCDEF",
    );
    expect(customPalette(parseXml("<styleSheet/>").root)).toEqual([]);
  });
});
