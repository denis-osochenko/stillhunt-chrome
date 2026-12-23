import { describe, expect, it } from "vitest";
import type { TrackerPreview } from "@/backends/types";
import { previewAdditions, previewRows } from "./preview-text";

const preview = (over: Partial<TrackerPreview> = {}): TrackerPreview => ({
  tab: "Sheet1",
  isTracker: false,
  missingColumns: [],
  missingTabs: [],
  dataRows: 0,
  canEdit: true,
  ...over,
});

describe("previewAdditions", () => {
  it("is empty when nothing is missing", () => {
    expect(previewAdditions(preview())).toBe("");
  });

  it("names the missing columns", () => {
    expect(
      previewAdditions(preview({ missingColumns: ["Company", "Title"] })),
    ).toBe("the columns Company, Title");
  });

  it("names the missing tabs", () => {
    expect(previewAdditions(preview({ missingTabs: ["Statuses"] }))).toBe(
      "the tabs Statuses",
    );
  });

  it("joins columns and tabs with a semicolon and 'and'", () => {
    expect(
      previewAdditions(
        preview({ missingColumns: ["Title"], missingTabs: ["Settings"] }),
      ),
    ).toBe("the columns Title; and the tabs Settings");
  });
});

describe("previewRows", () => {
  it("says 1 row for a single row", () => {
    expect(previewRows(preview({ dataRows: 1 }))).toBe("1 row");
  });

  it("says the count for other numbers, zero included", () => {
    expect(previewRows(preview({ dataRows: 0 }))).toBe("0 rows");
    expect(previewRows(preview({ dataRows: 3 }))).toBe("3 rows");
  });
});
