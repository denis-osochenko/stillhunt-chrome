import { describe, expect, it } from "vitest";
import {
  decodeXml,
  parseXml,
  unescapeXml,
  writeXml,
  XmlElement,
  XmlError,
} from "./xml";

describe("parseXml", () => {
  it("writes back an untouched document as it was read", () => {
    const xml =
      '<x:a xmlns:x="u" b="1 &lt; 2&#10;" c=""><!-- note --><x:d/> text &amp; <![CDATA[<raw>]]><?pi data?><e f="g">h</e></x:a>';
    expect(parseXml(`<?xml version="1.0"?>\n${xml}\n`).toString()).toBe(xml);
  });

  it("reads names, attributes and text whatever the prefix", () => {
    const root = parseXml(
      `<x:a r:id='it&apos;s "q"' id="n"><x:b>1</x:b><c><![CDATA[a<b]]> &#x41;&#66;</c></x:a>`,
    );
    expect(root.local).toBe("a");
    expect(root.getLocal("id")).toBe(`it's "q"`);
    expect(root.get("id")).toBe("n");
    expect(root.child("b")?.text()).toBe("1");
    expect(root.child("c")?.text()).toBe("a<b AB");
    expect(root.elements().map((e) => e.name)).toEqual(["x:b", "c"]);
    expect(root.make("new").name).toBe("x:new");
    expect(parseXml(root.toString()).getLocal("id")).toBe(`it's "q"`);
  });

  it.each([
    "",
    "text",
    "<a>",
    "<a></b>",
    "</a>",
    "<a/><b/>",
    "<a b=1/>",
    "<a",
    "< a/>",
    "<!DOCTYPE a><a/>",
    "<a><!-- </a>",
  ])("refuses %j", (xml) => {
    expect(() => parseXml(xml)).toThrow(XmlError);
  });
});

describe("XmlElement", () => {
  it("escapes what it is given", () => {
    const el = new XmlElement("a", { b: '<"&\n\t\r', n: 5 });
    el.setText("x < y & z");
    const back = parseXml(el.toString());
    expect(back.get("b")).toBe('<"&\n\t\r');
    expect(back.text()).toBe("x < y & z");
    el.setText("");
    expect(el.children).toEqual([]);
  });

  it("clones deeply and removes children", () => {
    const root = parseXml('<a k="v"><b><c/></b>t</a>');
    const copy = root.clone();
    root.remove(root.child("b") as XmlElement);
    expect(root.toString()).toBe('<a k="v">t</a>');
    expect(copy.toString()).toBe('<a k="v"><b><c/></b>t</a>');
  });
});

describe("encodings", () => {
  it("reads UTF-8 and UTF-16 and always writes UTF-8", () => {
    const xml = "<a>é</a>";
    const utf16 = (little: boolean): Uint8Array => {
      const v = new DataView(new ArrayBuffer(2 + xml.length * 2));
      v.setUint16(0, 0xfeff, little);
      [...xml].forEach((c, i) =>
        v.setUint16(2 + i * 2, c.charCodeAt(0), little),
      );
      return new Uint8Array(v.buffer);
    };
    for (const bytes of [
      new TextEncoder().encode(xml),
      utf16(true),
      utf16(false),
    ])
      expect(parseXml(decodeXml(bytes)).text()).toBe("é");
    expect(decodeXml(writeXml(parseXml(xml)))).toMatch(/UTF-8.*\n<a>é<\/a>$/);
  });

  it("reads the encoding a part declares, and refuses bytes that are not in it", () => {
    const part = (encoding: string, letter: number[]): Uint8Array => {
      const enc = (t: string): number[] => [...new TextEncoder().encode(t)];
      const head = `<?xml version="1.0" encoding="${encoding}"?>`;
      return Uint8Array.from([...enc(head + "<a>"), ...letter, ...enc("</a>")]);
    };
    const text = (b: Uint8Array): string => parseXml(decodeXml(b)).text();
    expect(text(part("ISO-8859-1", [0xe9]))).toBe("é");
    expect(text(part("UTF-8", [0xc3, 0xa9]))).toBe("é");
    // Some .NET programs declare UTF-16 and write UTF-8.
    expect(text(part("utf-16", [0xc3, 0xa9]))).toBe("é");
    expect(() => decodeXml(part("UTF-8", [0xe9]))).toThrow(XmlError);
    expect(() => decodeXml(part("made-up", [0x61]))).toThrow(XmlError);
  });

  it("leaves an unknown entity as it is", () => {
    expect(unescapeXml("&foo; &#0; &lt;")).toBe("&foo; &#0; <");
  });
});
