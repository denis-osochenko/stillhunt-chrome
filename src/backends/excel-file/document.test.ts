import { describe, expect, it } from "vitest";
import {
  fixtureXlsx,
  miniXlsx,
  packageProblems,
  sheetXml,
} from "@@/test/helpers/workbook";
import { openWorkbook } from "../ooxml/workbook";
import * as ops from "../ops/table-ops";
import { applyChange, readDocument, rowMapOf } from "./document";
import { inspectWorkbook } from "./inspect";
import { planFormat } from "./tracker-format";
import { SEED_CATEGORIES } from "@/tracker/categories";

const exported = () => openWorkbook(fixtureXlsx("google-export"));

describe("reading a workbook as a tracker", () => {
  it("reads a Google Sheets export: tables, labels and colours", async () => {
    const state = readDocument(await exported());
    expect(state.doc.tables.main).toEqual([
      [
        "Company",
        "Title",
        "Link",
        "Status",
        "Added on",
        "Updated on",
        "Salary",
        "Notes",
      ],
      [
        "Globex",
        "Designer",
        "https://example.com/1",
        "Applied",
        46000,
        46010,
        "",
        "note",
      ],
      ["Initech", "Developer", "", "Saved", 46001, 46002, "100k"],
    ]);
    const { schema, rows } = ops.parseDocument(state.doc);
    expect(schema.categories.map((c) => [c.name, c.color])).toEqual(
      SEED_CATEGORIES.map((c) => [c.name, c.color]),
    );
    expect(schema.labels.map((l) => l.label)).toEqual([
      "Saved",
      "Applied",
      "Interview",
      "Offer",
      "Rejected",
    ]);
    expect(rows[0]?.addedOn).toBe("2025-12-09");
    expect([state.main, state.last]).toEqual(["Tracker", 3]);
  });

  it("marks formula cells, and shows user numbers as the file does", async () => {
    const styles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="10"/></cellXfs></styleSheet>`;
    const wb = await openWorkbook(
      miniXlsx({
        styles,
        sheets: {
          Jobs: sheetXml([
            ["Company", "Title", "Chance", "Sum"],
            ["a", "b", { v: 0.5, s: 1 }, { f: "1+1", v: 2 }],
          ]),
        },
      }),
    );
    const { doc, main } = readDocument(wb);
    expect(main).toBe("Jobs");
    expect([...(doc.formulas ?? [])]).toEqual(["1:3"]);
    expect([...(doc.typed ?? [])]).toEqual([
      ["1:2", "50.00%"],
      ["1:3", "2"],
    ]);
  });

  it("previews a plain file", async () => {
    const wb = await openWorkbook(
      miniXlsx({
        sheets: {
          Sheet1: sheetXml([["Company", "Role"], ["a"], [], ["b"]]),
          Settings: sheetXml([]),
        },
      }),
    );
    expect(inspectWorkbook(wb)).toEqual({
      tab: "Sheet1",
      isTracker: false,
      missingColumns: [
        "Title",
        "Link",
        "Status",
        "Added on",
        "Updated on",
        "Salary",
        "Notes",
      ],
      missingTabs: ["Statuses", "Categories"],
      dataRows: 2,
      canEdit: true,
    });
  });

  it("rewrites an export's rules once, and keeps its dropdown", async () => {
    const wb = await exported();
    const planned = planFormat(wb, readDocument(wb));
    expect(planned.format?.rules?.list).toHaveLength(4);
    expect(planned.format?.statusDropdown).toBeUndefined();
    const next = applyChange(wb, {
      edits: [],
      format: planned.format,
      tables: { settings: planned.settings },
    });
    const bytes = await next.toBytes();
    expect(packageProblems(bytes)).toEqual([]);
    const again = await openWorkbook(bytes);
    expect(planFormat(again, readDocument(again))).toEqual({});
    expect(again.sheet("Tracker").toXml()).not.toContain("RIGHT($D1,7)");
  });

  it("keeps the user's rules after ours, in their order", async () => {
    const wb = await exported();
    const xml = wb
      .sheet("Tracker")
      .toXml()
      .replace(
        "<dataValidations",
        '<conditionalFormatting sqref="B2:B9"><cfRule type="expression" priority="2"><formula>1</formula></cfRule><cfRule type="expression" priority="7"><formula>2</formula></cfRule></conditionalFormatting><dataValidations',
      );
    const edited = (await exported()).copy();
    edited.pkg.set("xl/worksheets/sheet1.xml", xml);
    // A tab already parsed is not read again, so start from the bytes.
    const changed = await openWorkbook(await edited.toBytes());
    const next = applyChange(changed, {
      edits: [],
      format: planFormat(changed, readDocument(changed)).format,
    });
    const priorities = [
      ...next
        .sheet("Tracker")
        .toXml()
        .matchAll(/priority="(\d+)"/g),
    ].map((m) => Number(m[1]));
    expect(priorities).toEqual([1, 2, 3, 4, 6, 11]);
  });
});

describe("row maps", () => {
  it.each([
    ["nothing moves", 3, false, null, null],
    ["a sort", 3, false, [1, 0], [3, 2]],
    ["an insert already in place", 3, true, null, [null, 2, 3]],
    ["an insert sorted down", 3, true, [1, 0, 2], [2, null, 3]],
    ["an insert into an empty tab", 1, true, null, [null]],
  ] as const)("%s", (_, last, inserted, order, expected) => {
    const map = rowMapOf(last, inserted, order ? [...order] : order);
    expect(map?.order ?? null).toEqual(expected);
  });
});
