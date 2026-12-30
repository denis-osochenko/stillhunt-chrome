import { describe, expect, it, vi } from "vitest";
import { escapeText, SharedStrings, unescapeText } from "./strings";
import { parseXml } from "./xml";

const table = (items: string) =>
  parseXml(`<sst xmlns="m" count="9" uniqueCount="3">${items}</sst>`).root;

describe("shared strings", () => {
  it("reads plain and rich text without phonetic hints", () => {
    const s = new SharedStrings(
      table(
        '<si><t>a</t></si><si><r><t>b</t></r><r><rPr/><t xml:space="preserve"> c</t></r></si><si><t>x</t><rPh sb="0" eb="1"><t>no</t></rPh></si>',
      ),
      () => {},
    );
    expect([0, 1, 2, 7].map((i) => s.get(i))).toEqual(["a", "b c", "x", ""]);
  });

  it("adds a string once, before an extension list, and reuses plain ones only", () => {
    const root = table("<si><r><t>rich</t></r></si><si><t>a</t></si><extLst/>");
    const changed = vi.fn();
    const s = new SharedStrings(root, changed);
    expect(s.add("a")).toBe(1);
    expect(changed).not.toHaveBeenCalled();
    expect(s.add("rich")).toBe(2);
    expect(s.add("rich")).toBe(2);
    expect(s.add(" two\nlines")).toBe(3);
    expect(root.elements().map((e) => e.local)).toEqual([
      "si",
      "si",
      "si",
      "si",
      "extLst",
    ]);
    expect(root.toString()).toContain('<t xml:space="preserve"> two\nlines');
    expect(root.int("uniqueCount")).toBe(4);
    expect(root.get("count")).toBeUndefined();
  });

  it("escapes what XML cannot hold and reads it back", () => {
    const odd = "a\u0001b_x0041_\r";
    expect(escapeText(odd)).toBe("a_x0001_b_x005F_x0041__x000D_");
    expect(unescapeText(escapeText(odd))).toBe(odd);
  });
});
