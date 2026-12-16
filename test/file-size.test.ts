import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { trackedFiles } from "./helpers/source-files";

const root = path.resolve(__dirname, "..");
const MAX_LINES = 450;

const isTest = (f: string): boolean => /\.test\.[cm]?[jt]sx?$/.test(f);

describe("source file size", () => {
  it(`no non-test file under src/ is longer than ${MAX_LINES} lines`, () => {
    const long = trackedFiles("src")
      .map((f) => path.join(root, f))
      .filter((f) => !isTest(f))
      .map((f) => ({
        f: path.relative(path.join(root, "src"), f),
        n: fs.readFileSync(f, "utf8").split("\n").length,
      }))
      .filter((x) => x.n > MAX_LINES);
    expect(long).toEqual([]);
  });
});
