import { describe, expect, it } from "vitest";
import {
  folderCap,
  leavesUnit,
  lineCount,
  misnamedTests,
  oversizedFolders,
  unitOf,
} from "./layout-rules";

describe("lineCount", () => {
  it("counts 800 lines with a trailing newline as 800", () => {
    expect(lineCount("x\n".repeat(800))).toBe(800);
  });

  it("counts 800 lines without a trailing newline as 800", () => {
    expect(lineCount(Array(800).fill("x").join("\n"))).toBe(800);
  });

  it("counts the empty string as 0", () => {
    expect(lineCount("")).toBe(0);
  });
});

describe("oversizedFolders", () => {
  it("counts only non-test files and keeps folders over the cap", () => {
    expect(
      oversizedFolders(
        ["src/ui/a/1.ts", "src/ui/a/2.ts", "src/ui/a/2.test.ts"],
        () => 1,
      ),
    ).toEqual([{ dir: "src/ui/a", n: 2 }]);
  });

  it("returns folders sorted by dir and drops folders at the cap", () => {
    expect(
      oversizedFolders(
        ["src/b/1.ts", "src/b/2.ts", "src/a/1.ts", "src/a/2.ts", "src/c/1.ts"],
        () => 1,
      ),
    ).toEqual([
      { dir: "src/a", n: 2 },
      { dir: "src/b", n: 2 },
    ]);
  });

  it("returns nothing when every folder is within the cap", () => {
    expect(oversizedFolders(["src/a/1.ts"], () => 5)).toEqual([]);
  });
});

describe("folderCap", () => {
  it("is 12 under src/ui", () => {
    expect(folderCap("src/ui/board/panel")).toBe(12);
    expect(folderCap("src/ui")).toBe(12);
  });

  it("is 20 elsewhere", () => {
    expect(folderCap("src/tracker")).toBe(20);
  });
});

describe("misnamedTests", () => {
  it("flags a test whose base name matches no non-test file in its folder", () => {
    expect(
      misnamedTests(
        [
          "src/a/Board.svelte",
          "src/a/Board.layout.test.ts",
          "src/a/x.svelte.ts",
          "src/a/x.edits.svelte.test.ts",
          "src/a/menu-drag.test.ts",
        ],
        new Set(),
      ),
    ).toEqual(["src/a/menu-drag.test.ts"]);
  });

  it("skips exempt test files", () => {
    expect(
      misnamedTests(["src/a/theme.test.ts"], new Set(["src/a/theme.test.ts"])),
    ).toEqual([]);
  });
});

describe("unitOf", () => {
  it("maps a file inside a src/ui subfolder to that subfolder", () => {
    expect(unitOf("src/ui/board/panel/x.ts")).toBe("src/ui/board");
  });

  it("maps a file directly in src/ui to src/ui", () => {
    expect(unitOf("src/ui/x.ts")).toBe("src/ui");
  });

  it("maps other src subfolders to their first segment", () => {
    expect(unitOf("src/service/contract/x.ts")).toBe("src/service");
  });

  it("returns the path itself for a file directly in src", () => {
    expect(unitOf("src/config.ts")).toBe("src/config.ts");
  });

  it("maps test paths to test", () => {
    expect(unitOf("test/guards/x.test.ts")).toBe("test");
  });

  it("falls back to the first path segment elsewhere", () => {
    expect(unitOf("package.json")).toBe("package.json");
    expect(unitOf("docs/specs/x.md")).toBe("docs");
  });
});

describe("leavesUnit", () => {
  it("is true when the target sits in another unit", () => {
    expect(leavesUnit("src/ui/board/a.ts", "src/ui/kit/B.svelte")).toBe(true);
  });

  it("is false when both sides stay in the same unit", () => {
    expect(
      leavesUnit("src/ui/board/panel/a.ts", "src/ui/board/state/b.ts"),
    ).toBe(false);
  });
});
