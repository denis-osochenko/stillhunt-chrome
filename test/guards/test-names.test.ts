import { describe, expect, it } from "vitest";
import { misnamedTests } from "../helpers/layout-rules";
import { trackedFiles } from "../helpers/source-files";

// Tests with no single subject: the stylesheet tests.
const EXEMPT = new Set([
  "src/ui/styles/theme.test.ts",
  "src/ui/styles/focus.test.ts",
  "src/ui/styles/styles.test.ts",
]);

describe("test file names", () => {
  it("every src test starts with the base name of a file in its folder", () => {
    expect(misnamedTests(trackedFiles("src"), EXEMPT)).toEqual([]);
  });
});
