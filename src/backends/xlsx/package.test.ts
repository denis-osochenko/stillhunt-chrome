import { describe, expect, it } from "vitest";
import {
  buildZip,
  concat,
  rawEntries,
  utf8,
  type ZipSpec,
} from "@@/test/helpers/xlsx";
import { PackageError, XlsxPackage } from "./package";
import {
  attr,
  make,
  parseXml,
  setAttr,
  XmlError,
  type XmlDocument,
} from "./xml";

const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const STRICT = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const SHEET_TYPE = "application/vnd.x.worksheet+xml";
const RELS_TYPE = "application/vnd.openxmlformats-package.relationships+xml";

const types =
  '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  `<Default Extension="rels" ContentType="${RELS_TYPE}"/><Default Extension="XML" ContentType="application/xml"/>` +
  `<Override PartName="/XL/worksheets/Sheet1.xml" ContentType="${SHEET_TYPE}"/></Types>`;
const rels = (...list: string[]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join("")}</Relationships>`;
const rel = (id: string, type: string, target: string, extra = "") =>
  `<Relationship Id="${id}" Type="${type}" Target="${target}"${extra}/>`;

const files: Record<string, string> = {
  "[Content_Types].xml": types,
  "_rels/.rels": rels(rel("rId1", `${REL}/officeDocument`, "xl/workbook.xml")),
  "xl/Workbook.xml": "<workbook/>",
  "xl/_rels/workbook.xml.rels": rels(
    rel("rId1", `${REL}/worksheet`, "/xl/worksheets/sheet1.xml"),
    rel("rId7", `${STRICT}/theme`, "theme/theme%201.xml"),
  ),
  "xl/worksheets/sheet1.xml": "<worksheet/>",
  "xl/worksheets/_rels/sheet1.xml.rels": rels(
    rel("rId2", `${REL}/drawing`, "../drawings/drawing1.xml"),
    rel(
      "x",
      `${REL}/hyperlink`,
      "https://example.com/a",
      ' TargetMode="External"',
    ),
  ),
  "xl/drawings/drawing1.xml": "<drawing/>",
  "xl/theme/theme 1.xml": "<theme/>",
};

const zipOf = (over: Record<string, string | Uint8Array | null> = {}) =>
  buildZip(
    Object.entries({ ...files, ...over }).flatMap(([name, data]): ZipSpec[] =>
      data === null ? [] : [{ name, data }],
    ),
  );
const open = (over?: Parameters<typeof zipOf>[0]) =>
  XlsxPackage.open(zipOf(over));
const contents = (zip: Uint8Array) =>
  new Map(
    rawEntries(zip).map((e) => [e.name, new TextDecoder().decode(e.content)]),
  );

function utf16(s: string, big: boolean): Uint8Array {
  const out = new Uint8Array(2 + s.length * 2);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0xfeff, !big);
  for (let i = 0; i < s.length; i++)
    view.setUint16(2 + i * 2, s.charCodeAt(i), !big);
  return out;
}

function docOf(pkg: XlsxPackage, part: string): XmlDocument {
  const doc = pkg.xml(part);
  if (!doc) throw new Error(`No part ${part}`);
  return doc;
}

describe("package.ts opening", () => {
  it.each([
    ["not a zip", utf8("nope")],
    ["no content types", zipOf({ "[Content_Types].xml": null })],
    ["broken content types", zipOf({ "[Content_Types].xml": "<Types>" })],
    ["no root relationships", zipOf({ "_rels/.rels": null })],
    ["no workbook relationship", zipOf({ "_rels/.rels": rels() })],
    ["a missing workbook", zipOf({ "xl/Workbook.xml": null })],
    ["another kind of document", zipOf({ "xl/Workbook.xml": "<document/>" })],
    [
      "two parts differing in case",
      zipOf({ "XL/workbook.xml": "<workbook/>" }),
    ],
  ])("throws PackageError on %s", async (_, bytes) => {
    await expect(XlsxPackage.open(bytes)).rejects.toThrow(PackageError);
  });

  it("lists parts and compares names without case", async () => {
    const pkg = await open();
    expect(pkg.parts()).toContain("/xl/Workbook.xml");
    expect(pkg.parts()).not.toContain("/[Content_Types].xml");
    expect(pkg.parts()).toHaveLength(Object.keys(files).length - 1);
    expect(pkg.has("/XL/workbook.XML")).toBe(true);
    expect(pkg.has("/xl/none.xml")).toBe(false);
    expect(pkg.text("/xl/workbook.xml")).toBe("<workbook/>");
    expect(pkg.text("/xl/none.xml")).toBeUndefined();
    expect(pkg.xml("/xl/none.xml")).toBeUndefined();
  });

  it("gives content types by override, then extension", async () => {
    const pkg = await open();
    expect(pkg.contentType("/xl/worksheets/sheet1.xml")).toBe(SHEET_TYPE);
    expect(pkg.contentType("/xl/workbook.xml")).toBe("application/xml");
    expect(pkg.contentType("/xl/media/a.png")).toBeUndefined();
  });

  it("resolves relationships", async () => {
    const pkg = await open();
    expect(pkg.rels("/")).toEqual([
      {
        id: "rId1",
        type: "officeDocument",
        target: "/xl/Workbook.xml",
        external: false,
      },
    ]);
    expect(pkg.rels("/xl/workbook.xml").map((r) => [r.type, r.target])).toEqual(
      [
        ["worksheet", "/xl/worksheets/sheet1.xml"],
        ["theme", "/xl/theme/theme 1.xml"],
      ],
    );
    expect(pkg.rels("/xl/worksheets/sheet1.xml")).toEqual([
      {
        id: "rId2",
        type: "drawing",
        target: "/xl/drawings/drawing1.xml",
        external: false,
      },
      {
        id: "x",
        type: "hyperlink",
        target: "https://example.com/a",
        external: true,
      },
    ]);
    expect(pkg.rels("/xl/drawings/drawing1.xml")).toEqual([]);
  });

  it("decodes BOM and UTF-16 parts and writes them back as UTF-8", async () => {
    const decl = (e: string) =>
      `<?xml version="1.0" encoding="${e}"?><a>ž😀</a>`;
    const pkg = await open({
      "bom.xml": concat([Uint8Array.of(0xef, 0xbb, 0xbf), utf8(decl("utf-8"))]),
      "le.xml": utf16(decl("UTF-16"), false),
      "be.xml": utf16(decl("UTF-16"), true),
    });
    for (const part of ["/bom.xml", "/le.xml", "/be.xml"]) {
      expect(docOf(pkg, part).root.children).toEqual([{ text: "ž😀" }]);
      pkg.touch(part);
    }
    const out = contents(await pkg.save());
    expect(out.get("bom.xml")).toBe(decl("utf-8"));
    expect(out.get("le.xml")).toBe(decl("UTF-8"));
    expect(out.get("be.xml")).toBe(decl("UTF-8"));
  });

  it("refuses to guess at bytes it cannot decode", async () => {
    const pkg = await open({
      "bad.xml": Uint8Array.of(60, 97, 62, 0xff, 60, 47, 97, 62),
      "latin.xml": '<?xml version="1.0" encoding="ISO-8859-1"?><a/>',
    });
    expect(() => pkg.xml("/bad.xml")).toThrow(XmlError);
    expect(() => pkg.xml("/latin.xml")).toThrow(XmlError);
  });
});

describe("package.ts changing and saving", () => {
  it("saves an untouched package entry by entry verbatim", async () => {
    const source = zipOf();
    const pkg = await XlsxPackage.open(source);
    pkg.xml("/xl/worksheets/sheet1.xml");
    pkg.rels("/");
    expect(pkg.dirty()).toBe(false);
    expect(rawEntries(await pkg.save())).toEqual(rawEntries(source));
  });

  it("writes only a touched part anew", async () => {
    const source = zipOf();
    const pkg = await XlsxPackage.open(source);
    const doc = docOf(pkg, "/xl/worksheets/sheet1.xml");
    expect(pkg.xml("/XL/worksheets/sheet1.xml")).toBe(doc);
    setAttr(doc.root, "a", "1");
    pkg.touch("/xl/worksheets/sheet1.xml");
    expect(pkg.dirty()).toBe(true);
    expect(pkg.text("/xl/worksheets/sheet1.xml")).toBe('<worksheet a="1"/>');
    const after = rawEntries(await pkg.save());
    const before = rawEntries(source);
    expect(after.map((e) => e.name)).toEqual(before.map((e) => e.name));
    after.forEach((e, i) => {
      if (e.name !== "xl/worksheets/sheet1.xml")
        expect(e.data).toEqual(before[i]?.data);
      else
        expect(new TextDecoder().decode(e.content)).toBe('<worksheet a="1"/>');
    });
  });

  it("throws when touching a part that is not there", async () => {
    const pkg = await open();
    expect(() => pkg.touch("/xl/none.xml")).toThrow();
  });

  it("adds and replaces parts with their content types", async () => {
    const pkg = await open();
    pkg.put("/xl/worksheets/sheet2.xml", "<worksheet/>", SHEET_TYPE);
    pkg.put("/XL/WORKBOOK.xml", "<workbook b='1'/>", "application/xml");
    const doc = parseXml("<styles/>");
    pkg.put("/xl/styles.xml", doc, "application/x-styles");
    expect(pkg.xml("/xl/styles.xml")).toBe(doc);
    setAttr(doc.root, "n", "2");
    pkg.put("/xl/worksheets/sheet1.xml", "<worksheet c='3'/>", "other/type");

    const again = await XlsxPackage.open(await pkg.save());
    expect(again.contentType("/xl/worksheets/sheet2.xml")).toBe(SHEET_TYPE);
    expect(again.contentType("/xl/styles.xml")).toBe("application/x-styles");
    expect(again.contentType("/xl/worksheets/sheet1.xml")).toBe("other/type");
    expect(again.text("/xl/styles.xml")).toBe('<styles n="2"/>');
    expect(again.text("/xl/workbook.xml")).toBe("<workbook b='1'/>");
    expect(again.parts().filter((p) => /workbook\.xml$/i.test(p))).toEqual([
      "/xl/Workbook.xml",
    ]);
    // The default already says it: no override.
    expect(again.text("/[Content_Types].xml")).not.toContain("/xl/Workbook");
  });

  it("removes a part with its override, its rels and what targets it", async () => {
    const pkg = await open();
    pkg.remove("/xl/Worksheets/Sheet1.xml");
    expect(pkg.has("/xl/worksheets/sheet1.xml")).toBe(false);
    expect(pkg.has("/xl/worksheets/_rels/sheet1.xml.rels")).toBe(false);
    expect(pkg.rels("/xl/workbook.xml").map((r) => r.id)).toEqual(["rId7"]);
    const out = contents(await pkg.save());
    expect([...out.keys()]).not.toContain("xl/worksheets/sheet1.xml");
    expect([...out.keys()]).not.toContain(
      "xl/worksheets/_rels/sheet1.xml.rels",
    );
    expect(out.get("[Content_Types].xml")).not.toContain("Override");
    expect(out.get("_rels/.rels")).toBe(files["_rels/.rels"]);
    expect(out.has("xl/drawings/drawing1.xml")).toBe(true);
  });

  it("finds an override written percent-encoded", async () => {
    const pkg = await open({
      "[Content_Types].xml": types.replace(
        "/XL/worksheets/Sheet1.xml",
        "/xl/theme/theme%201.xml",
      ),
    });
    expect(pkg.contentType("/xl/theme/theme 1.xml")).toBe(SHEET_TYPE);
    pkg.remove("/xl/theme/theme 1.xml");
    expect(pkg.text("/[Content_Types].xml")).not.toContain("Override");
  });

  it("labels a rewritten US-ASCII part as UTF-8", async () => {
    const pkg = await open({
      "a.xml": '<?xml version="1.0" encoding="us-ascii"?><a/>',
    });
    setAttr(docOf(pkg, "/a.xml").root, "v", "ž");
    pkg.touch("/a.xml");
    expect(contents(await pkg.save()).get("a.xml")).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a v="ž"/>',
    );
  });

  it("can put a removed part back under the same name", async () => {
    const pkg = await open();
    pkg.remove("/xl/drawings/drawing1.xml");
    pkg.put("/xl/drawings/drawing1.xml", "<new/>", "application/xml");
    const out = contents(await pkg.save());
    expect(out.get("xl/drawings/drawing1.xml")).toBe("<new/>");
  });

  it("adds relationships with fresh ids and relative targets", async () => {
    const pkg = await open();
    const sheet = "/xl/worksheets/sheet1.xml";
    expect(pkg.addRel(sheet, `${REL}/table`, "/xl/tables/table1.xml")).toBe(
      "rId3",
    );
    expect(pkg.addRel(sheet, `${REL}/hyperlink`, "mailto:a@b.c")).toBe("rId4");
    expect(pkg.addRel("/", `${REL}/custom`, "/docProps/custom.xml")).toBe(
      "rId2",
    );
    expect(
      pkg.addRel(
        "/xl/drawings/drawing1.xml",
        `${REL}/image`,
        "/xl/media/a b.png",
      ),
    ).toBe("rId1");
    const text = pkg.text("/xl/worksheets/_rels/sheet1.xml.rels");
    expect(text).toContain('Target="../tables/table1.xml"');
    expect(text).toContain('Target="mailto:a@b.c" TargetMode="External"');
    expect(pkg.text("/_rels/.rels")).toContain('Target="docProps/custom.xml"');
    expect(pkg.rels("/xl/drawings/drawing1.xml")[0]?.target).toBe(
      "/xl/media/a b.png",
    );
    const again = await XlsxPackage.open(await pkg.save());
    expect(again.rels(sheet).map((r) => r.target)).toContain(
      "/xl/tables/table1.xml",
    );
  });

  it("shares the parsed rels part with the caller", async () => {
    const pkg = await open();
    const part = "/xl/_rels/workbook.xml.rels";
    const doc = docOf(pkg, part);
    doc.root.children.push(
      make(doc.root, "Relationship", {
        Id: "rId9",
        Type: "t/x",
        Target: "a.xml",
      }),
    );
    expect(pkg.rels("/xl/workbook.xml").at(-1)?.target).toBe("/xl/a.xml");
    expect(attr(doc.root, "xmlns")).toBeDefined();
  });

  it("builds a package from empty", async () => {
    const pkg = XlsxPackage.empty();
    expect(pkg.parts()).toEqual([]);
    pkg.put("/xl/workbook.xml", "<workbook/>", "application/x-main+xml");
    pkg.addRel("/", `${REL}/officeDocument`, "/xl/workbook.xml");
    const again = await XlsxPackage.open(await pkg.save());
    expect(again.parts().sort()).toEqual(["/_rels/.rels", "/xl/workbook.xml"]);
    expect(again.contentType("/_rels/.rels")).toBe(RELS_TYPE);
    expect(again.contentType("/xl/workbook.xml")).toBe(
      "application/x-main+xml",
    );
  });
});
