import { describe, expect, it } from "vitest";
import { strToU8 } from "fflate";
import { TrackerError } from "@/errors";
import * as ops from "@/backends/ops/table-ops";
import type { TrackerDocument } from "@/backends/ops/table-ops";
import { createWorkbook, readWorkbook, writeWorkbook } from "./workbook";
import { readZip } from "./zip";
import { xlsxBytes } from "@@/test/helpers/xlsx";

const text = (bytes: Uint8Array, path: string): string =>
  new TextDecoder().decode(readZip(bytes).get(path));
import {
  parseXml,
  serializeXml,
  elementChildren,
  childElement,
  type XmlElement,
} from "./xml";

const TODAY = "2026-03-15";

const empty = (): TrackerDocument => ({
  tables: { main: [], statuses: [], settings: [], categories: [] },
  rules: [],
});

/** A tidy new tracker with two jobs, as the backend builds it. */
function tracker(mode: "single" | "history" = "single"): TrackerDocument {
  const seeded = ops.ensureFormatting(
    ops.ensureSchema(ops.setStatusMode(empty(), mode)),
  );
  let doc = seeded;
  doc = ops.insertRow(
    doc,
    {
      company: "Acme",
      title: "Eng",
      status: "Applied",
      addedOn: "2026-03-01",
      updatedOn: "2026-03-02",
    } as never,
    TODAY,
  ).doc;
  doc = ops.insertRow(
    doc,
    {
      company: "Globex",
      title: "Ops",
      status: "Offer",
      addedOn: "2026-03-01",
      updatedOn: "2026-03-03",
    } as never,
    TODAY,
  ).doc;
  return ops.ensureFormatting(ops.sortDocument(doc).doc);
}

function sheetOf(bytes: Uint8Array, name: string): XmlElement {
  const parts = readZip(bytes);
  const wb = parseXml(new TextDecoder().decode(parts.get("xl/workbook.xml")));
  const sheets = childElement(wb.root, "sheets") as XmlElement;
  const idx = elementChildren(sheets, "sheet").findIndex(
    (s) => s.attrs.find((a) => a.name === "name")?.value === name,
  );
  return parseXml(
    new TextDecoder().decode(parts.get(`xl/worksheets/sheet${idx + 1}.xml`)),
  ).root;
}

describe("createWorkbook", () => {
  it("makes the four tabs with the seed in the file, and reads back as the same document", () => {
    const bytes = createWorkbook(tracker());
    const wb = readWorkbook(bytes);
    expect(readZip(bytes).has("xl/worksheets/sheet4.xml")).toBe(true);
    expect(wb.doc.tables.main[0]).toEqual([
      "Company",
      "Title",
      "Link",
      "Status",
      "Added on",
      "Updated on",
      "Salary",
      "Notes",
    ]);
    expect(wb.doc.tables.main).toHaveLength(3);
    expect(wb.doc.tables.main[1]?.slice(0, 5)).toEqual([
      "Globex",
      "Ops",
      "",
      "Offer",
      "2026-03-01",
    ]);
    expect(wb.doc.tables.statuses[0]).toEqual(["Label", "Category"]);
    expect(wb.doc.tables.settings).toContainEqual(["Status mode", "Single"]);
    expect(wb.doc.tables.categories).toContainEqual([
      "Offer",
      "#B6D7A8",
      "Got an offer, or accepted one. Congrats!",
    ]);
    expect(wb.doc.rules.filter((r) => r.ours)).toHaveLength(4);
  });

  it("writes no Status dropdown in history mode, only the category one", () => {
    const xml = serializeXml({
      prolog: [],
      root: sheetOf(createWorkbook(tracker("history")), "Tracker"),
      epilog: [],
    });
    expect(xml).not.toContain("dataValidation");
  });

  it("writes the filter, frozen header, dropdowns and colour rules a new tracker has", () => {
    const bytes = createWorkbook(tracker());
    const main = sheetOf(bytes, "Tracker");
    const xml = serializeXml({ prolog: [], root: main, epilog: [] });
    expect(xml).toContain('<autoFilter ref="A1:H3"/>');
    expect(xml).toContain('state="frozen"');
    expect(xml).toContain('sqref="D2:D1048576"');
    expect(xml).toContain("Statuses!$A$2:$A$1048576");
    expect(xml).toContain('priority="1"');
    const cats = serializeXml({
      prolog: [],
      root: sheetOf(bytes, "Statuses"),
      epilog: [],
    });
    expect(cats).toContain("Categories!$A$2:$A$1048576");
  });

  it("creates a file that writes back unchanged", () => {
    const wb = readWorkbook(createWorkbook(tracker()));
    expect(writeWorkbook(wb, wb.doc)).toBeNull();
  });
});

describe("writeWorkbook", () => {
  it("returns null for the document as read", () => {
    const wb = readWorkbook(createWorkbook(tracker()));
    expect(writeWorkbook(wb, structuredClone(wb.doc))).toBeNull();
  });

  it("writes a new job and reads it back in sorted place, with its dates", () => {
    const bytes = createWorkbook(tracker());
    const wb = readWorkbook(bytes);
    const added = ops.insertRow(
      wb.doc,
      {
        company: "Initech",
        title: "QA",
        status: "Saved",
        addedOn: "2026-03-10",
        updatedOn: "2026-03-10",
      } as never,
      TODAY,
    ).doc;
    const sorted = ops.sortDocument(added).doc;
    const out = writeWorkbook(wb, sorted);
    expect(out).not.toBeNull();
    const again = readWorkbook(out as Uint8Array);
    // Categories in tab order: Offer, Saved, Applied, In progress, Closed.
    expect(again.doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Initech",
      "Acme",
    ]);
    expect(again.doc.tables.main).toHaveLength(4);
    expect(
      again.doc.tables.main.find((r) => r[0] === "Initech")?.slice(4, 6),
    ).toEqual(["2026-03-10", "2026-03-10"]);
    // The second write of the same document is a no-op.
    expect(writeWorkbook(again, again.doc)).toBeNull();
  });

  it("does not duplicate the rules or dropdowns on a second write", () => {
    const wb = readWorkbook(createWorkbook(tracker()));
    const changed = ops.setSetting(wb.doc, "freshHours", "24");
    const out = writeWorkbook(wb, changed) as Uint8Array;
    const again = readWorkbook(out);
    expect(again.doc.rules.filter((r) => r.ours)).toHaveLength(4);
    const xml = serializeXml({
      prolog: [],
      root: sheetOf(out, "Tracker"),
      epilog: [],
    });
    expect(xml.split("Statuses!$A$2").length - 1).toBe(1);
  });
});

describe("refusals on open", () => {
  it("refuses bytes that are not a zip", () => {
    expect(() => readWorkbook(strToU8("hello, not a workbook"))).toThrow(
      TrackerError,
    );
    try {
      readWorkbook(strToU8("hello, not a workbook"));
    } catch (e) {
      expect((e as TrackerError).code).toBe("FileNotExcel");
    }
  });

  it("refuses an OLE container with the encryption streams as encrypted, and other OLE files as not Excel", () => {
    const head = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const enc = new Uint8Array([
      ...head,
      ...new TextEncoder().encode("x"),
      ...[..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]),
    ]);
    expect(() => readWorkbook(enc)).toThrow(
      expect.objectContaining({ code: "FileEncrypted" }) as never,
    );
    const legacy = new Uint8Array([...head, 0, 0, 0, 0]);
    try {
      readWorkbook(legacy);
    } catch (e) {
      expect((e as TrackerError).code).toBe("FileNotExcel");
    }
  });
});

describe("the colours and headers a written file holds", () => {
  const rgbsOf = (bytes: Uint8Array): string[] =>
    [...text(bytes, "xl/styles.xml").matchAll(/rgb="([^"]*)"/g)].map(
      (m) => m[1] as string,
    );
  const CATEGORY_HEADER = ["Category", "Color", "Meaning"];

  it("writes the Categories header as text, never as a colour", () => {
    const bytes = createWorkbook(tracker());
    expect(readWorkbook(bytes).doc.tables.categories[0]).toEqual(
      CATEGORY_HEADER,
    );
  });

  it("writes every colour of a created file as a valid ARGB value", () => {
    const rgbs = rgbsOf(createWorkbook(tracker()));
    expect(rgbs.length).toBeGreaterThan(0);
    for (const rgb of rgbs) expect(rgb).toMatch(/^[0-9A-F]{8}$/);
  });

  it("adds the Categories tab to a Tracker-only file with no invalid colour", () => {
    const only = xlsxBytes([
      {
        name: "Tracker",
        rows: [
          ["Company", "Title", "Status", "Added on", "Updated on"],
          ["Acme", "Eng", "Applied", null, null],
        ],
      },
    ]);
    const wb = readWorkbook(only);
    const out = writeWorkbook(wb, ops.withSeedTabs(wb.doc)) as Uint8Array;
    const again = readWorkbook(out);
    expect(again.doc.tables.categories[0]).toEqual(CATEGORY_HEADER);
    expect(again.doc.tables.categories).toContainEqual([
      "Offer",
      "#B6D7A8",
      "Got an offer, or accepted one. Congrats!",
    ]);
    for (const rgb of rgbsOf(out)) expect(rgb).toMatch(/^[0-9A-F]{8}$/);
  });
});
