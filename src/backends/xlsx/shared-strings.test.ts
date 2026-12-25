import { describe, expect, it } from "vitest";
import { rawBook } from "@@/test/helpers/workbook";
import { decodeText, encodeText, richText } from "./shared-strings";
import { Workbook } from "./workbook";
import { parseXml } from "./xml";

describe("shared-strings", () => {
  it("joins the runs of a formatted text and leaves out reading aids", () => {
    const si = parseXml(
      "<si><r><rPr><b/></rPr><t>Acme</t></r><r><t xml:space='preserve'> GmbH</t></r><rPh sb='0' eb='1'><t>no</t></rPh><phoneticPr/></si>",
    ).root;
    expect(richText(si)).toBe("Acme GmbH");
  });

  it("escapes and reads characters XML cannot hold", () => {
    for (const s of ["a\u0001b", "_x0041_", "a\tb\nc", "👍", "x\ud800y"])
      expect(decodeText(encodeText(s))).toBe(s);
    expect(encodeText("a\u0001b")).toBe("a_x0001_b");
    expect(encodeText("👍\tplain")).toBe("👍\tplain");
  });

  it("adds a text once and keeps the ones that are there", async () => {
    const book = await Workbook.open(rawBook({ sheets: [{ name: "A" }] }));
    const first = book.strings.add(" spaced ");
    expect(book.strings.add(" spaced ")).toBe(first);
    expect(book.strings.add("other")).toBe(first + 1);
    expect(book.strings.get(first)).toBe(" spaced ");
    const part = book.pkg.parts().find((p) => p.endsWith("sharedStrings.xml"));
    expect(book.pkg.text(part ?? "")).toContain(
      '<t xml:space="preserve"> spaced </t>',
    );
  });
});
