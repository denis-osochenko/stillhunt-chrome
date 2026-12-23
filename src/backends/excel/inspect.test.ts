import { describe, expect, it } from "vitest";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import type { TrackerDocument } from "@/backends/ops/table-ops";
import { MAIN_TAB, previewDocument } from "./inspect";

const doc = (main: string[][], side = true): TrackerDocument => ({
  tables: {
    main,
    statuses: side
      ? [
          ["Label", "Category"],
          ["Applied", "In progress"],
        ]
      : [],
    settings: side
      ? [
          ["Key", "Value"],
          ["Status mode", "Single"],
        ]
      : [],
    categories: side
      ? [
          ["Name", "Colour", "Meaning"],
          ["In progress", "", ""],
        ]
      : [],
  },
  rules: [],
});

describe("previewDocument", () => {
  it("a tracker with every column and tab needs nothing", () => {
    expect(
      previewDocument(doc([[...STANDARD_COLUMNS], ["A", "B"]]), true),
    ).toEqual({
      tab: MAIN_TAB,
      isTracker: true,
      missingColumns: [],
      missingTabs: [],
      dataRows: 1,
      canEdit: true,
    });
  });

  it("lists the standard columns and the empty tabs it would add", () => {
    const p = previewDocument(
      doc([["Company", "Title", "Notes"]], false),
      false,
    );
    expect(p.isTracker).toBe(true);
    expect(p.missingColumns).toEqual(
      STANDARD_COLUMNS.filter(
        (c) => !["Company", "Title", "Notes"].includes(c),
      ),
    );
    expect(p.missingTabs).toEqual(["Statuses", "Categories", "Settings"]);
    expect(p.canEdit).toBe(false);
  });

  it("a header-only or empty main tab is not a tracker and has no data rows", () => {
    expect(previewDocument(doc([]), true)).toMatchObject({
      isTracker: false,
      dataRows: 0,
    });
    expect(previewDocument(doc([["Company"]]), true)).toMatchObject({
      isTracker: false,
    });
  });

  it("does not count blank rows as data", () => {
    const p = previewDocument(
      doc([
        ["Company", "Title"],
        ["", ""],
        ["  ", null as never],
      ]),
      true,
    );
    expect(p.dataRows).toBe(0);
  });
});
