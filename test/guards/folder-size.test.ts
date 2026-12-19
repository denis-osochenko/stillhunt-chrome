import { describe, expect, it } from "vitest";
import { folderCap, oversizedFolders } from "../helpers/layout-rules";
import { trackedFiles } from "../helpers/source-files";

describe("folder size", () => {
  it("no src folder holds more non-test files than its cap (12 under src/ui, 20 elsewhere)", () => {
    expect(oversizedFolders(trackedFiles("src"), folderCap)).toEqual([]);
  });
});
