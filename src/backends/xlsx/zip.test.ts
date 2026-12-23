import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { readZip, writeZip } from "./zip";

describe("readZip and writeZip", () => {
  it("reads the parts of a zip and skips directory entries", () => {
    const bytes = zipSync({
      "a/": new Uint8Array(),
      "a/b.xml": strToU8("<x/>"),
      "c.txt": strToU8("hi"),
    });
    const parts = readZip(bytes);
    expect([...parts.keys()].sort()).toEqual(["a/b.xml", "c.txt"]);
    expect(new TextDecoder().decode(parts.get("a/b.xml"))).toBe("<x/>");
  });

  it("writes the parts back with their bytes unchanged", () => {
    const parts = new Map([
      ["[Content_Types].xml", strToU8("<Types/>")],
      ["xl/data.bin", new Uint8Array([0, 1, 2, 255])],
    ]);
    const again = readZip(writeZip(parts));
    expect([...again.keys()]).toEqual(["[Content_Types].xml", "xl/data.bin"]);
    expect(again.get("xl/data.bin")).toEqual(new Uint8Array([0, 1, 2, 255]));
    expect(new TextDecoder().decode(again.get("[Content_Types].xml"))).toBe(
      "<Types/>",
    );
  });

  it("throws on bytes that are not a zip", () => {
    expect(() => readZip(strToU8("not a zip at all, definitely"))).toThrow();
  });
});
