import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { trackedFiles } from "../helpers/source-files";

const root = path.resolve(__dirname, "../..");

describe("source text", () => {
  it("no tracked source file holds a NUL byte (git would treat it as binary)", () => {
    const offenders = trackedFiles("src")
      .filter((f) => /\.(ts|js|css|html|svelte|json|md)$/.test(f))
      .filter((f) => fs.readFileSync(path.join(root, f)).includes(0));
    expect(offenders).toEqual([]);
  });
});
