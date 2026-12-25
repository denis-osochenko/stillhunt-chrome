import { describe, expect, it } from "vitest";
import { partsOf, zipOf } from "@@/test/helpers/xlsx";
import { ZipError, inflateEntry, readZip } from "./zip";
import { XmlError } from "./xml";
import { Package } from "./package";
import { descendants, setText } from "./xml";

const XML_DECL = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n`;
const MAIN_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const SHEET_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const REL_CT = "application/vnd.openxmlformats-package.relationships+xml";

const CONTENT_TYPES = `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="${REL_CT}"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MAIN_CT}"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${SHEET_CT}"/></Types>`;
const ROOT_RELS = `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="urn:office" Target="xl/workbook.xml"/></Relationships>`;
const WORKBOOK_RELS = `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="urn:sheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="urn:link" Target="https://example.com/x" TargetMode="External"/></Relationships>`;
const SHEET_RELS = `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="urn:comments" Target="../comments1.xml"/><Relationship Id="rId2" Type="urn:abs" Target="/xl/shared.xml"/></Relationships>`;
const WORKBOOK = `${XML_DECL}<workbook xmlns="urn:wb"><sheets><sheet name="Tracker" r:id="rId1" xmlns:r="urn:r"/></sheets></workbook>`;
const SHEET = `${XML_DECL}<worksheet xmlns="urn:ws"><sheetData><row r="2"><c r="A2"><v>1</v></c></row></sheetData></worksheet>`;

function baseParts(): Record<string, string | Uint8Array> {
  return {
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": ROOT_RELS,
    "xl/workbook.xml": WORKBOOK,
    "xl/_rels/workbook.xml.rels": WORKBOOK_RELS,
    "xl/worksheets/sheet1.xml": SHEET,
    "xl/worksheets/_rels/sheet1.xml.rels": SHEET_RELS,
    "xl/media/image1.png": Uint8Array.from(
      { length: 512 },
      (_, i) => (i * 37) & 0xff,
    ),
    "xl/shared.xml": "<shared/>",
  };
}

/** A UTF-16 part with its byte order mark. */
function utf16(text: string, bigEndian: boolean): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out.set(bigEndian ? [0xfe, 0xff] : [0xff, 0xfe]);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++)
    view.setUint16(2 + i * 2, text.charCodeAt(i), !bigEndian);
  return out;
}

function rawEntries(bytes: Uint8Array): Record<string, Uint8Array> {
  return Object.fromEntries(readZip(bytes).map((e) => [e.name, e.data]));
}

describe("Package.open", () => {
  it("lists the parts in archive order, and finds them case-insensitively", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    expect(pkg.names()).toEqual(Object.keys(baseParts()));
    expect(pkg.has("XL/Workbook.XML")).toBe(true);
    expect(pkg.has("xl/missing.xml")).toBe(false);
    expect(pkg.changed).toBe(false);
  });

  it("refuses an archive without [Content_Types].xml", async () => {
    const parts = baseParts();
    delete parts["[Content_Types].xml"];
    await expect(Package.open(await zipOf(parts))).rejects.toBeInstanceOf(
      ZipError,
    );
  });

  it("refuses a broken [Content_Types].xml", async () => {
    const parts = {
      ...baseParts(),
      "[Content_Types].xml": "<Types><Default></Types>",
    };
    await expect(Package.open(await zipOf(parts))).rejects.toBeInstanceOf(
      XmlError,
    );
  });

  it("reads a .vml part that does not parse, and fails only when xml() is asked for it", async () => {
    const parts = {
      ...baseParts(),
      "xl/drawings/vmlDrawing1.vml": "<xml><unclosed",
    };
    const pkg = await Package.open(await zipOf(parts));
    expect(pkg.text("xl/drawings/vmlDrawing1.vml")).toBe("<xml><unclosed");
    expect(() => pkg.xml("xl/drawings/vmlDrawing1.vml")).toThrow(XmlError);
    expect(() => pkg.xml("xl/drawings/vmlDrawing1.vml")).toThrow(XmlError);
  });

  it("reads UTF-16LE and UTF-16BE parts by their byte order mark", async () => {
    const text = `<?xml version="1.0" encoding="UTF-16"?><note>é 名</note>`;
    const pkg = await Package.open(
      await zipOf({
        ...baseParts(),
        "xl/le.xml": utf16(text, false),
        "xl/be.xml": utf16(text, true),
      }),
    );
    expect(pkg.text("xl/le.xml")).toBe(text);
    expect(pkg.text("xl/be.xml")).toBe(text);
  });

  it("parses a part once and returns the same object", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    expect(pkg.xml("xl/workbook.xml")).toBe(pkg.xml("xl/workbook.xml"));
  });
});

describe("Package save", () => {
  it("writes back unchanged parts byte for byte and keeps the order", async () => {
    const original = await zipOf(baseParts());
    const pkg = await Package.open(original);
    const saved = await pkg.save();
    expect(readZip(saved).map((e) => e.name)).toEqual(Object.keys(baseParts()));
    const before = readZip(original);
    const after = readZip(saved);
    expect(after).toEqual(before);
    expect(await partsOf(saved)).toEqual(await partsOf(original));
  });

  it("copies an unchanged binary part and an unchanged XML part exactly while another part changes", async () => {
    const original = await zipOf(baseParts());
    const pkg = await Package.open(original);
    const [row] = descendants(pkg.xml("xl/worksheets/sheet1.xml").root, "row");
    if (!row) throw new Error("no row");
    row.attrs.push(["spans", `"1:1"`]);
    pkg.touch("xl/worksheets/sheet1.xml");
    expect(pkg.changed).toBe(true);

    const saved = await pkg.save();
    const oldData = rawEntries(original);
    const newData = rawEntries(saved);
    expect(newData["xl/media/image1.png"]).toEqual(
      oldData["xl/media/image1.png"],
    );
    expect(newData["xl/workbook.xml"]).toEqual(oldData["xl/workbook.xml"]);
    const image = readZip(saved).find((e) => e.name === "xl/media/image1.png");
    expect(image && (await inflateEntry(image))).toEqual(
      Uint8Array.from({ length: 512 }, (_, i) => (i * 37) & 0xff),
    );
    const texts = await partsOf(saved);
    expect(texts["xl/worksheets/sheet1.xml"]).toBe(
      SHEET.replace('<row r="2">', '<row r="2" spans="1:1">'),
    );
    expect(texts["xl/workbook.xml"]).toBe(WORKBOOK);
  });

  it("text() shows the tree's changes, and save writes them once touched", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    const root = pkg.xml("xl/worksheets/sheet1.xml").root;
    const [v] = descendants(root, "v");
    if (!v) throw new Error("no value");
    setText(v, "42");
    expect(pkg.text("xl/worksheets/sheet1.xml")).toBe(
      SHEET.replace("<v>1</v>", "<v>42</v>"),
    );
    pkg.touch("xl/worksheets/sheet1.xml");
    const texts = await partsOf(await pkg.save());
    expect(texts["xl/worksheets/sheet1.xml"]).toBe(
      SHEET.replace("<v>1</v>", "<v>42</v>"),
    );
  });

  it("saves a touched UTF-16 part as UTF-8 and its declaration says so", async () => {
    const text = `<?xml version="1.0" encoding="UTF-16"?><note>old</note>`;
    for (const bigEndian of [false, true]) {
      const pkg = await Package.open(
        await zipOf({ ...baseParts(), "xl/note.xml": utf16(text, bigEndian) }),
      );
      const note = pkg.xml("xl/note.xml").root;
      note.children = ["new"];
      pkg.touch("xl/note.xml");
      const texts = await partsOf(await pkg.save());
      expect(texts["xl/note.xml"]).toBe(
        `<?xml version="1.0" encoding="UTF-8"?><note>new</note>`,
      );
    }
  });

  it("gives a touched part without a declaration one that says UTF-8", async () => {
    const pkg = await Package.open(
      await zipOf({ ...baseParts(), "xl/plain.xml": "<p>a</p>" }),
    );
    pkg.touch("xl/plain.xml");
    const texts = await partsOf(await pkg.save());
    const plain = texts["xl/plain.xml"] ?? "";
    expect(plain.startsWith(XML_DECL)).toBe(true);
    expect(plain.endsWith("<p>a</p>")).toBe(true);
  });

  it("returns a valid archive when nothing changed", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    const saved = await pkg.save();
    expect(Object.keys(await partsOf(saved))).toEqual(Object.keys(baseParts()));
  });
});

describe("Package parts", () => {
  it("adds a part last and records its content type", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    pkg.add("xl/worksheets/sheet2.xml", SHEET_CT, "<worksheet/>");
    expect(pkg.has("xl/worksheets/sheet2.xml")).toBe(true);
    expect(pkg.contentType("xl/worksheets/sheet2.xml")).toBe(SHEET_CT);
    expect(pkg.text("xl/worksheets/sheet2.xml")).toBe("<worksheet/>");
    expect(pkg.names().at(-1)).toBe("xl/worksheets/sheet2.xml");
    expect(pkg.changed).toBe(true);

    const reopened = await Package.open(await pkg.save());
    expect(reopened.text("xl/worksheets/sheet2.xml")).toBe("<worksheet/>");
    expect(reopened.contentType("xl/worksheets/sheet2.xml")).toBe(SHEET_CT);
  });

  it("uses the extension default when the content type of an added part matches it", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    pkg.add("docProps/custom.xml", "application/xml", "<c/>");
    const texts = await partsOf(await pkg.save());
    expect(texts["[Content_Types].xml"]).not.toContain("/docProps/custom.xml");
  });

  it("reads an override first, then the extension default, then nothing", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    expect(pkg.contentType("xl/worksheets/sheet1.xml")).toBe(SHEET_CT);
    expect(pkg.contentType("xl/media/image1.png")).toBeUndefined();
    expect(pkg.contentType("xl/shared.xml")).toBe("application/xml");
  });

  it("removes a part with its rels part and its content-type override", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    pkg.remove("xl/worksheets/sheet1.xml");
    expect(pkg.has("xl/worksheets/sheet1.xml")).toBe(false);
    expect(pkg.has("xl/worksheets/_rels/sheet1.xml.rels")).toBe(false);
    expect(pkg.contentType("xl/worksheets/sheet1.xml")).toBe("application/xml");

    const texts = await partsOf(await pkg.save());
    expect(Object.keys(texts)).not.toContain("xl/worksheets/sheet1.xml");
    expect(texts["[Content_Types].xml"]).not.toContain(
      "/xl/worksheets/sheet1.xml",
    );
    expect(texts["[Content_Types].xml"]).toContain("/xl/workbook.xml");
  });

  it("keeps the prefixes of [Content_Types].xml and .rels when it adds to them", async () => {
    const prefixed = {
      ...baseParts(),
      "[Content_Types].xml": `${XML_DECL}<ns0:Types xmlns:ns0="http://schemas.openxmlformats.org/package/2006/content-types"><ns0:Default Extension="rels" ContentType="${REL_CT}"/><ns0:Default Extension="xml" ContentType="application/xml"/></ns0:Types>`,
      "_rels/.rels": `${XML_DECL}<ns0:Relationships xmlns:ns0="http://schemas.openxmlformats.org/package/2006/relationships"><ns0:Relationship Id="rId1" Type="urn:office" Target="xl/workbook.xml"/></ns0:Relationships>`,
    };
    const pkg = await Package.open(await zipOf(prefixed));
    pkg.add("xl/extra.bin.xml", SHEET_CT, "<e/>");
    pkg.addRel("", "urn:extra", "xl/extra.bin.xml");
    const texts = await partsOf(await pkg.save());
    expect(texts["[Content_Types].xml"]).toContain(
      `<ns0:Override PartName="/xl/extra.bin.xml" ContentType="${SHEET_CT}"/>`,
    );
    expect(texts["_rels/.rels"]).toContain(
      `<ns0:Relationship Id="rId2" Type="urn:extra" Target="xl/extra.bin.xml"/>`,
    );
  });

  it("removing a part that is not there does nothing", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    pkg.remove("xl/none.xml");
    expect(pkg.names()).toEqual(Object.keys(baseParts()));
  });
});

describe("Package relationships", () => {
  it("resolves targets against the source part and keeps external URLs", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    expect(pkg.rels("xl/workbook.xml")).toEqual([
      {
        id: "rId1",
        type: "urn:sheet",
        target: "xl/worksheets/sheet1.xml",
        external: false,
      },
      {
        id: "rId2",
        type: "urn:link",
        target: "https://example.com/x",
        external: true,
      },
    ]);
    expect(pkg.rels("xl/worksheets/sheet1.xml")).toEqual([
      {
        id: "rId1",
        type: "urn:comments",
        target: "xl/comments1.xml",
        external: false,
      },
      { id: "rId2", type: "urn:abs", target: "xl/shared.xml", external: false },
    ]);
    expect(pkg.rels("")).toEqual([
      {
        id: "rId1",
        type: "urn:office",
        target: "xl/workbook.xml",
        external: false,
      },
    ]);
  });

  it("answers an empty list for a part without relationships", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    expect(pkg.rels("xl/shared.xml")).toEqual([]);
  });

  it("adds a relationship with a relative target and the next id", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    const id = pkg.addRel(
      "xl/workbook.xml",
      "urn:comments",
      "xl/comments1.xml",
    );
    expect(id).toBe("rId3");
    expect(pkg.rels("xl/workbook.xml").at(-1)).toEqual({
      id: "rId3",
      type: "urn:comments",
      target: "xl/comments1.xml",
      external: false,
    });
    const texts = await partsOf(await pkg.save());
    expect(texts["xl/_rels/workbook.xml.rels"]).toContain(
      `<Relationship Id="rId3" Type="urn:comments" Target="comments1.xml"/>`,
    );
  });

  it("writes a target relative to a source in a folder", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    expect(
      pkg.addRel("xl/worksheets/sheet1.xml", "urn:x", "xl/comments1.xml"),
    ).toBe("rId3");
    const id = pkg.addRel(
      "xl/worksheets/sheet1.xml",
      "urn:y",
      "/xl/worksheets/other.xml",
    );
    expect(id).toBe("rId4");
    const texts = await partsOf(await pkg.save());
    expect(texts["xl/worksheets/_rels/sheet1.xml.rels"]).toContain(
      `Target="../comments1.xml"`,
    );
    expect(texts["xl/worksheets/_rels/sheet1.xml.rels"]).toContain(
      `Target="other.xml"`,
    );
  });

  it("creates the rels part when the source has none", async () => {
    const parts = baseParts();
    delete parts["xl/worksheets/_rels/sheet1.xml.rels"];
    const pkg = await Package.open(await zipOf(parts));
    expect(pkg.has("xl/worksheets/_rels/sheet1.xml.rels")).toBe(false);
    const id = pkg.addRel("xl/shared.xml", "urn:comments", "xl/comments1.xml");
    expect(id).toBe("rId1");
    expect(pkg.has("xl/_rels/shared.xml.rels")).toBe(true);
    const texts = await partsOf(await pkg.save());
    expect(texts["xl/_rels/shared.xml.rels"]).toContain(
      `<Relationship Id="rId1" Type="urn:comments" Target="comments1.xml"/>`,
    );
    expect(pkg.rels("xl/shared.xml")).toEqual([
      {
        id: "rId1",
        type: "urn:comments",
        target: "xl/comments1.xml",
        external: false,
      },
    ]);
  });

  it("removes a relationship by id", async () => {
    const pkg = await Package.open(await zipOf(baseParts()));
    pkg.removeRel("xl/workbook.xml", "rId2");
    expect(pkg.rels("xl/workbook.xml").map((r) => r.id)).toEqual(["rId1"]);
    expect(pkg.changed).toBe(true);
    const texts = await partsOf(await pkg.save());
    expect(texts["xl/_rels/workbook.xml.rels"]).not.toContain("example.com");
  });
});
