import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { trackedFiles } from "../helpers/source-files";
import { lineCount } from "../helpers/layout-rules";

const root = path.resolve(__dirname, "../..");
const MAX_LINES = 450;
const MAX_TEST_LINES = 800;

const isTest = (f: string): boolean => /\.test\.[cm]?[jt]sx?$/.test(f);

describe("source file size", () => {
  it(`no non-test file under src/ is longer than ${MAX_LINES} lines`, () => {
    const long = trackedFiles("src")
      .map((f) => path.join(root, f))
      .filter((f) => !isTest(f))
      .map((f) => ({
        f: path.relative(path.join(root, "src"), f),
        n: lineCount(fs.readFileSync(f, "utf8")),
      }))
      .filter((x) => x.n > MAX_LINES);
    expect(long).toEqual([]);
  });

  it(`no site or picker page or stylesheet is longer than ${MAX_LINES} lines`, () => {
    const long = [...trackedFiles("site"), ...trackedFiles("picker")]
      .filter((f) => /\.(css|html)$/.test(f))
      .map((f) => ({
        f,
        n: lineCount(fs.readFileSync(path.join(root, f), "utf8")),
      }))
      .filter((x) => x.n > MAX_LINES);
    expect(long).toEqual([]);
  });

  it(`no test file is longer than ${MAX_TEST_LINES} lines`, () => {
    const long = ["src", "test", "tools", "picker", "site"]
      .flatMap((d) => trackedFiles(d))
      .filter(isTest)
      .map((f) => ({
        f,
        n: lineCount(fs.readFileSync(path.join(root, f), "utf8")),
      }))
      .filter((x) => x.n > MAX_TEST_LINES);
    expect(long).toEqual([]);
  });

  it(`no test support TypeScript file is longer than ${MAX_TEST_LINES} lines`, () => {
    const long = ["test", "e2e", "tools", "picker/src"]
      .flatMap((d) => trackedFiles(d))
      .filter((f) => f.endsWith(".ts"))
      .map((f) => ({
        f,
        n: lineCount(fs.readFileSync(path.join(root, f), "utf8")),
      }))
      .filter((x) => x.n > MAX_TEST_LINES);
    expect(long.map((x) => `${x.f}: ${x.n} lines`)).toEqual([]);
  });
});
