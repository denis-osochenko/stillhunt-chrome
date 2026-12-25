import { describe, expect, it } from "vitest";
import { parseXml, type XmlElement } from "../container/xml";
import { PLAIN_THEME } from "@@/test/helpers/xlsx";
import { colorHex, themeColors } from "./fill-colors";

function colorOf(attrs: string): XmlElement {
  return parseXml(`<color ${attrs}/>`).root;
}

const theme = themeColors(parseXml(PLAIN_THEME).root);

describe("themeColors", () => {
  it("lists the colours in file index order: lt1, dk1, lt2, dk2, accents, hyperlinks", () => {
    expect(theme).toEqual([
      "#FFFFFF", // lt1
      "#000000", // dk1
      "#EEECE1", // lt2
      "#1F497D", // dk2
      "#4F81BD", // accent1
      "#C0504D",
      "#9BBB59",
      "#8064A2",
      "#4BACC6",
      "#F79646", // accent6
      "#0000FF", // hlink
      "#800080", // folHlink
    ]);
  });

  it("is empty without a theme part", () => {
    expect(themeColors(undefined)).toEqual([]);
  });
});

describe("colorHex", () => {
  it("reads an rgb colour, dropping the alpha of an ARGB value", () => {
    expect(colorHex(colorOf('rgb="FFFF0000"'), theme)).toBe("#FF0000");
    expect(colorHex(colorOf('rgb="00ABCDEF"'), theme)).toBe("#ABCDEF");
    expect(colorHex(colorOf('rgb="ff00ff"'), theme)).toBe("#FF00FF");
  });

  it("reads indexed colours from the default palette", () => {
    expect(colorHex(colorOf('indexed="2"'), theme)).toBe("#FF0000");
    expect(colorHex(colorOf('indexed="9"'), theme)).toBe("#FFFFFF");
    expect(colorHex(colorOf('indexed="22"'), theme)).toBe("#C0C0C0");
    expect(colorHex(colorOf('indexed="63"'), theme)).toBe("#333333");
  });

  it("treats indexed 64 and 65 and auto colours as automatic (null)", () => {
    expect(colorHex(colorOf('indexed="64"'), theme)).toBeNull();
    expect(colorHex(colorOf('indexed="65"'), theme)).toBeNull();
    expect(colorHex(colorOf('auto="1"'), theme)).toBeNull();
    expect(colorHex(undefined, theme)).toBeNull();
  });

  it("reads a theme colour by its file index", () => {
    expect(colorHex(colorOf('theme="0"'), theme)).toBe("#FFFFFF");
    expect(colorHex(colorOf('theme="4"'), theme)).toBe("#4F81BD");
    expect(colorHex(colorOf('theme="99"'), theme)).toBeNull();
  });

  it("applies a positive tint to a theme colour through its lightness", () => {
    // Excel's "Accent 1, lighter 40%".
    expect(
      colorHex(colorOf('theme="4" tint="0.39997558519241921"'), theme),
    ).toBe("#95B3D7");
  });

  it("applies a negative tint to an rgb colour through its lightness", () => {
    // Excel's "Accent 1, darker 25%" is 366092; the float lightness gives one level more in red.
    expect(
      colorHex(colorOf('theme="4" tint="-0.249977111117893"'), theme),
    ).toBe("#376092");
    expect(colorHex(colorOf('rgb="FF808080" tint="-0.5"'), theme)).toBe(
      "#404040",
    );
  });
});
