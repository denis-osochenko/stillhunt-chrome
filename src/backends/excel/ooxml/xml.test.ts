import { describe, expect, it } from "vitest";
import {
  appendTo,
  escape,
  parseXml,
  setAttr,
  splice,
  unescape,
  type El,
} from "./xml";

const kid = (el: El, name: string): El => el.child(name) as El;

describe("parseXml", () => {
  it("reads attributes in both quotes, entities and > inside them", () => {
    const el = parseXml(`<a b="1 &gt; 0" c='x "y" >' r:id = "rId1" bb="2"/>`);
    expect(el.attr("b")).toBe("1 > 0");
    expect(el.attr("c")).toBe('x "y" >');
    expect(el.attr("bb")).toBe("2");
    expect(el.attr("id")).toBeUndefined();
    expect(el.nsAttr("id")).toBe("rId1");
    expect([...el.attrs().keys()]).toEqual(["b", "c", "r:id", "bb"]);
  });

  it("compares local names and keeps prefixes and offsets", () => {
    const src = `<?xml version="1.0"?><x:a><x:b/><!-- <x:no> --><x:b t="1">v</x:b ></x:a>`;
    const root = parseXml(src);
    expect([root.name, root.prefix]).toEqual(["a", "x:"]);
    expect(root.all("b").map((b) => b.outer)).toEqual([
      "<x:b/>",
      '<x:b t="1">v</x:b >',
    ]);
    expect([...root.descendants()]).toHaveLength(2);
  });

  it("joins text, drops comments, takes CDATA as it is and reads line ends as XML does", () => {
    const root = parseXml(
      `<t>a &amp; <!-- no -->b\r\n<![CDATA[<c> &amp;]]><i>skip</i>&#x41;&#66;</t>`,
    );
    expect(root.text).toBe("a & b\n<c> &amp;AB");
    expect(kid(root, "i").text).toBe("skip");
    expect(parseXml("<t/>").text).toBe("");
  });

  it.each([
    ["a DOCTYPE", `<!DOCTYPE a [<!ENTITY x "y">]><a/>`],
    ["an end tag that does not match", "<a><b></a></b>"],
    ["an element without an end", "<a><b></b>"],
    ["a tag without an end", '<a b="1'],
    ["two roots", "<a/><b/>"],
    ["nothing", "text"],
    ["an open comment", "<a><!-- "],
  ])("refuses %s", (_, src) => {
    expect(() => parseXml(src)).toThrow(/^unreadable/);
  });
});

describe("text", () => {
  it("never writes a character XML cannot hold", () => {
    expect(escape("a\u0000b\u0002c\u000bd\u001fe\uffff f\ud83d")).toBe(
      "abcde f",
    );
    expect(escape("\u007f 😀")).toBe("\u007f 😀");
  });

  it("escapes and unescapes both ways", () => {
    const s = `<a> & "b" 'c'\r\n\té 😀`;
    expect(escape(s)).not.toMatch(/[<>"\r\n\t]/);
    expect(unescape(escape(s))).toBe(s);
    expect(unescape("&unknown; &#0; &apos;")).toBe("&unknown; &#0; '");
  });
});

describe("splice", () => {
  it("applies several edits in any order and keeps the order at one place", () => {
    expect(
      splice("0123456789", [
        { start: 8, end: 9, text: "H" },
        { start: 2, end: 2, text: "a" },
        { start: 2, end: 2, text: "b" },
        { start: 3, end: 5, text: "" },
      ]),
    ).toBe("01ab2567H9");
  });

  it("refuses edits that overlap", () => {
    expect(() =>
      splice("0123", [
        { start: 0, end: 2, text: "" },
        { start: 1, end: 3, text: "" },
      ]),
    ).toThrow("overlapping");
  });
});

describe("edits of an element", () => {
  const apply = (src: string, edit: (el: El) => ReturnType<typeof setAttr>) =>
    splice(src, [edit(parseXml(src))]);

  it("sets, adds and removes an attribute", () => {
    expect(apply(`<a b="1" c='2'/>`, (e) => setAttr(e, "c", "<3"))).toBe(
      `<a b="1" c="&lt;3"/>`,
    );
    expect(apply(`<a b="1"/>`, (e) => setAttr(e, "d", "4"))).toBe(
      `<a d="4" b="1"/>`,
    );
    expect(
      apply(`<a b="1" c="2">x</a>`, (e) => setAttr(e, "c", undefined)),
    ).toBe(`<a b="1">x</a>`);
    expect(apply(`<a/>`, (e) => setAttr(e, "c", undefined))).toBe(`<a/>`);
  });

  it("appends to an element and opens an empty one", () => {
    expect(apply("<x:a><b/></x:a>", (e) => appendTo(e, "<c/>"))).toBe(
      "<x:a><b/><c/></x:a>",
    );
    expect(apply('<x:a b="1"/>', (e) => appendTo(e, "<c/>"))).toBe(
      '<x:a b="1"><c/></x:a>',
    );
  });
});
