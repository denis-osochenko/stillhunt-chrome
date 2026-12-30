import { describe, expect, it } from "vitest";
import { previewOf } from "./preview";

describe("previewOf", () => {
  it("counts rows with text and lists what is missing", () => {
    const p = previewOf("Jobs", [["Company", "Title"], ["a"], [" "], ["b"]], {
      statuses: {},
    });
    expect(p).toMatchObject({
      tab: "Jobs",
      isTracker: true,
      dataRows: 2,
      missingTabs: ["Categories", "Settings"],
    });
    expect(p.missingColumns).toContain("Status");
  });

  it("an empty tab is not a tracker", () => {
    expect(previewOf("Sheet1", [], {}).isTracker).toBe(false);
  });
});
