import { describe, expect, it } from "vitest";
import { encode, parseXml, writeXml, XmlElement } from "./xml";

const root = (text: string): XmlElement => parseXml(text).root;

describe("parseXml and writeXml", () => {
  it("keeps prefixes, attribute order, escapes, comments and CDATA", () => {
    const body =
      '<x:a xmlns:x="u" z="1" b="&quot;q&#10;"><!-- c --><x:b/>t &amp; u<![CDATA[<raw>]]><x:c d="2"> </x:c></x:a>';
    const text = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`;
    expect(writeXml(parseXml(text))).toBe(text);
  });

  it("reads single-quoted attributes, even with a double quote inside", () => {
    const el = root(`<a b='say "hi"' c = "1"/>`);
    expect(el.get("b")).toBe('say "hi"');
    expect(el.int("c")).toBe(1);
    expect(root(el.toString()).get("b")).toBe('say "hi"');
  });

  it("decodes entities in text and attributes and encodes them back", () => {
    const el = root('<a b="&lt;&#x41;">&gt;&#66;</a>');
    expect(el.get("b")).toBe("<A");
    expect(el.text()).toBe(">B");
    expect(encode('a<b>&"\r\u0001')).toBe("a&lt;b&gt;&amp;&quot;&#13;");
  });

  it.each([
    "<a>",
    "<a></b>",
    "<a/><b/>",
    "text",
    "<a b=1/>",
    '<a b="1" b="2"/>',
    "<!DOCTYPE a><a/>",
    "<a",
    "",
  ])("refuses %j", (text) => {
    expect(() => parseXml(text)).toThrow();
  });
});

describe("XmlElement", () => {
  it("finds children by its own prefix and any descendant by local name", () => {
    const el = root(
      '<x:a xmlns:x="u" xmlns:r="v" r:id="rId3"><x:b/><y:b/><x:c><y:d/></x:c></x:a>',
    );
    expect(el.all("b")).toHaveLength(1);
    expect([...el.descendants("d")]).toHaveLength(1);
    expect(el.getPrefixed("id")).toBe("rId3");
    expect(el.make("n", { v: 1 }).toString()).toBe('<x:n v="1"/>');
  });

  it("inserts in schema order", () => {
    const el = root("<a><b/><d/></a>");
    el.insertInOrder(el.make("c"), ["b", "c", "d"]);
    el.insertInOrder(el.make("d"), ["b", "c", "d"]);
    expect(el.elements().map((e) => e.name)).toEqual(["b", "c", "d", "d"]);
  });

  it("clones deeply", () => {
    const el = root('<a b="1"><c/></a>');
    const copy = el.clone();
    copy.set("b", 2);
    copy.children = [];
    expect(el.toString()).toBe('<a b="1"><c/></a>');
  });
});
