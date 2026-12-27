import { describe, expect, it } from "vitest";
import { decodeBytes, parseXml, writeXml, XmlElement } from "./xml";

const roundTrip = (s: string) => writeXml(parseXml(s));

describe("xml", () => {
  it("writes back exactly what it read", () => {
    const s = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<!-- a > b --><x:root xmlns:x="u" a='1 > 0'  b="&#10;"><x:c r="A1" /> text &amp; more<![CDATA[<raw>]]><?pi x?><!-- c --><y z="'"><q/></y></x:root>`;
    expect(roundTrip(s)).toBe(s);
  });

  it("finds elements by name whatever their prefix, and new ones take the parent's", () => {
    const { root } = parseXml('<x:a xmlns:x="u"><x:b n="1"/><b n="2"/></x:a>');
    expect(root.all("b").map((e) => e.attr("n"))).toEqual(["1", "2"]);
    expect(root.make("c").tag).toBe("x:c");
    expect([...root.deep()]).toHaveLength(2);
  });

  it("reads and changes attributes without touching the others", () => {
    const { root } = parseXml(`<a  rid='x' r:id="rId1" r="&quot;&#x41;"/>`);
    expect(root.attr("r")).toBe('"A');
    expect(root.attr("id")).toBeUndefined();
    expect(root.prefixed("id")).toBe("rId1");
    root.set("r", 'B<"').set("n", 3);
    const out: string[] = [];
    root.write(out);
    expect(out.join("")).toBe(
      `<a  rid='x' r:id="rId1" r="B&lt;&quot;" n="3"/>`,
    );
    root.set("rid", null).set("gone", null);
    expect(root.attr("rid")).toBeUndefined();
    expect(root.attr("r")).toBe('B<"');
  });

  it("reads text with entities, CDATA and characters outside the BMP", () => {
    const { root } = parseXml(
      "<t>a &lt;b&gt; &#x1F600;<!-- no --><![CDATA[&amp;]]></t>",
    );
    expect(root.text).toBe("a <b> 😀&amp;");
    root.text = "x < y\r& z";
    expect(root.children).toEqual(["x &lt; y&#13;&amp; z"]);
  });

  it("refuses malformed text and document types", () => {
    for (const s of [
      "",
      "plain",
      "<a>",
      "<a></b>",
      "<a",
      '<a b="></a>',
      "<!DOCTYPE a><a/>",
      "<a><!-- </a>",
    ])
      expect(() => parseXml(s), s).toThrow(
        expect.objectContaining({ code: "FileUnreadable" }),
      );
  });

  it("clones deeply", () => {
    const el = new XmlElement("a", ' b="1"', [new XmlElement("c")]);
    const copy = el.clone();
    copy.first("c")?.set("x", 1);
    expect(el.first("c")?.attr("x")).toBeUndefined();
  });

  it("decodes UTF-8 with a mark and UTF-16, naming the new encoding", () => {
    const s = '<?xml version="1.0" encoding="UTF-16"?><a>é</a>';
    const le = new Uint8Array(2 + s.length * 2);
    le.set([0xff, 0xfe]);
    [...s].forEach((c, i) => {
      le[2 + i * 2] = c.charCodeAt(0);
      le[3 + i * 2] = c.charCodeAt(0) >> 8;
    });
    expect(decodeBytes(le)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a>é</a>',
    );
    expect(
      decodeBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x3c, 0x61, 0x2f, 0x3e])),
    ).toBe("<a/>");
  });
});
