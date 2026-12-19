import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { trackedFiles } from "../helpers/source-files";

const root = path.resolve(__dirname, "../..");
// The helper wraps vi.waitFor; its own test and this guard name it.
const ALLOWED = new Set([
  "test/helpers/until.ts",
  "test/helpers/until.test.ts",
  "test/guards/polling.test.ts",
]);

const files = ["src", "test", "tools", "picker", "site"]
  .flatMap((dir) => trackedFiles(dir))
  .filter((f) => /\.ts$/.test(f) && !ALLOWED.has(f));

describe("polling", () => {
  it("finds the test sources", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("no test calls vi.waitFor directly: until() polls every 1 ms instead of every 50", () => {
    const direct = files.filter((f) =>
      fs.readFileSync(path.join(root, f), "utf8").includes("vi.waitFor("),
    );
    expect(direct).toEqual([]);
  });
});
