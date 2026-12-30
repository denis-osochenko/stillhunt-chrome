import { describe, expect, it } from "vitest";
import { makeBook, NS, type BookSpec } from "@@/test/fakes/excel/make-book";
import { makeZip } from "@@/test/fakes/excel/zip";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { Package, resolveTarget } from "./package";
import { readZip } from "./zip";

const SPEC: BookSpec = { sheets: [{ name: "One", rows: [["a", 1]] }] };
const NOW = new Date(2026, 11, 22);
const TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const open = (spec: Partial<BookSpec> = {}) =>
  Package.open(makeBook({ ...SPEC, ...spec }));

describe("Package", () => {
  it.each([
    ["relative targets", {}],
    ["absolute targets", { absolute: true }],
    ["a workbook at another path", { workbookPath: "book/main.xml" }],
    ["prefixes", { prefix: true }],
  ])("finds the workbook and its parts: %s", async (_, spec) => {
    const pkg = await open(spec);
    const wb = pkg.workbookPath();
    const sheet = pkg.rels(wb).find((r) => r.kind === "worksheet");
    expect(pkg.xml(sheet?.target ?? "").name).toBe("worksheet");
    expect(pkg.contentType(sheet?.target ?? "")).toBe(TYPE);
  });

  it.each([
    [
      "macro",
      { workbookType: "application/vnd.ms-excel.sheet.macroEnabled.main+xml" },
    ],
    [
      "template",
      {
        workbookType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml",
      },
    ],
    [
      "binary",
      {
        workbookType: "application/vnd.ms-excel.sheet.binary.macroEnabled.main",
      },
    ],
    ["strict", { namespace: "http://purl.oclc.org/ooxml/spreadsheetml/main" }],
    [
      "strict (the transitional namespace on a prefix it does not use)",
      {
        namespace: `http://purl.oclc.org/ooxml/spreadsheetml/main" xmlns:unused="${NS}`,
      },
    ],
  ])("refuses a %s workbook", async (_, spec) => {
    const pkg = await open(spec);
    expect(() => pkg.workbookPath()).toThrow(/^unreadable/);
  });

  it("refuses a zip that is no package and one without a workbook", async () => {
    await expect(
      Package.open(makeZip([{ name: "a.txt", data: "x" }])),
    ).rejects.toThrow(/^unreadable/);
    const pkg = await Package.open(
      makeZip([{ name: "[Content_Types].xml", data: "<Types/>" }]),
    );
    expect(() => pkg.workbookPath()).toThrow(/^unreadable/);
  });

  it("writes an untouched book with byte-equal entries", async () => {
    const source = makeBook(SPEC);
    const pkg = await Package.open(source);
    pkg.setText("xl/workbook.xml", pkg.text("xl/workbook.xml"));
    expect(pkg.changed).toBe(false);
    const out = await pkg.bytes(NOW);
    expect(readZip(out)).toEqual(readZip(source));
  });

  it("changes one part and leaves the others", async () => {
    const source = makeBook(SPEC);
    const pkg = await Package.open(source);
    const path = "xl/worksheets/sheet1.xml";
    pkg.setText(path, pkg.text(path).replace("<v>1</v>", "<v>2</v>"));
    expect(pkg.changed).toBe(true);
    expect(pkg.xml(path).src).toContain("<v>2</v>");
    const out = await pkg.bytes(NOW);
    expect(checkXlsx(out)).toEqual([]);
    const before = readZip(source);
    readZip(out).forEach((e, i) => {
      expect(e.name).toBe(before[i]?.name);
      if (e.name !== path) expect(e).toEqual(before[i]);
    });
  });

  it("reads UTF-16 by its byte order mark and writes a change as UTF-8", async () => {
    const path = "xl/styles.xml";
    const pkg = await open();
    const styles = pkg.text(path).replace('"UTF-8"', '"UTF-16"');
    const files = readZip(makeBook(SPEC));
    const parts = [...unzip(makeBook(SPEC))].map(([name, data]) => ({
      name,
      data:
        name === path
          ? new Uint8Array(Buffer.from(`\uFEFF${styles}`, "utf16le"))
          : new Uint8Array(data),
    }));
    expect(files).toHaveLength(parts.length);
    const wide = await Package.open(makeZip(parts));
    expect(wide.xml(path).name).toBe("styleSheet");
    wide.setText(path, wide.text(path).replace("Calibri", "Arial"));
    const out =
      unzip(await wide.bytes(NOW))
        .get(path)
        ?.toString("utf8") ?? "";
    expect(out).toContain('encoding="UTF-8"');
    expect(out).toContain("Arial");
  });

  it("adds a part with its relationship and content type, and drops it again", async () => {
    const source = makeBook(SPEC);
    const pkg = await Package.open(source);
    const wb = pkg.workbookPath();
    const added = pkg.addPart(
      wb,
      (n) => `xl/worksheets/sheet${n}.xml`,
      "worksheet",
      TYPE,
      "<worksheet/>",
    );
    expect(added.path).toBe("xl/worksheets/sheet2.xml");
    expect(pkg.contentType(added.path)).toBe(TYPE);
    expect(pkg.rels(wb).find((r) => r.id === added.id)?.target).toBe(
      added.path,
    );
    expect(checkXlsx(await pkg.bytes(NOW))).toEqual([]);
    pkg.dropPart(wb, added.path);
    expect(pkg.has(added.path)).toBe(false);
    expect(pkg.rels(wb).some((r) => r.target === added.path)).toBe(false);
    expect(checkXlsx(await pkg.bytes(NOW))).toEqual([]);
  });

  it("makes relationships for a part that had none", async () => {
    const pkg = await open();
    const { id } = pkg.addPart(
      "xl/worksheets/sheet1.xml",
      (n) => `xl/comments${n}.xml`,
      "comments",
      "application/x+xml",
      "<comments/>",
    );
    expect(id).toBe("rId1");
    expect(pkg.rels("xl/worksheets/sheet1.xml")).toMatchObject([
      { kind: "comments", target: "xl/comments1.xml", external: false },
    ]);
  });
});

describe("resolveTarget", () => {
  it("handles relative, absolute and dotted targets", () => {
    expect(resolveTarget("xl/worksheets/a.xml", "../charts/b.xml")).toBe(
      "xl/charts/b.xml",
    );
    expect(resolveTarget("xl/worksheets/a.xml", "/xl/c.xml#x")).toBe(
      "xl/c.xml",
    );
    expect(resolveTarget("", "./xl/w.xml")).toBe("xl/w.xml");
  });
});

describe("relationships of other kinds", () => {
  it("an address outside the file, and a type of its own", async () => {
    const pkg = await open();
    const sheet = "xl/worksheets/sheet1.xml";
    const link = pkg.addExternal(sheet, "hyperlink", "https://a.example/?b&c");
    const { id } = pkg.addPart(
      sheet,
      (n) => `xl/t${n}.xml`,
      "threadedComment",
      "application/x+xml",
      "<t/>",
    );
    pkg.setRelationshipType(sheet, id, "http://example/2017/threadedComment");
    expect(pkg.rels(sheet)).toMatchObject([
      { id: link, target: "https://a.example/?b&c", external: true },
      { id, kind: "threadedComment", target: "xl/t1.xml", external: false },
    ]);
    expect(() => pkg.setRelationshipType(sheet, "rId99", "x")).toThrow();
    expect(checkXlsx(await pkg.bytes(NOW))).toEqual([]);
  });
});
