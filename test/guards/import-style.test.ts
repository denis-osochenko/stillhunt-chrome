import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { leavesUnit } from "../helpers/layout-rules";
import { trackedFiles } from "../helpers/source-files";

const root = path.resolve(__dirname, "../..");

// Static imports and re-exports must start a line: fixture strings embedding
// import text (lint-rules.test.ts) start with a quote, not with the keyword.
const STATIC = /^[ \t]*(?:import|export)\b[^"';]*?"([^"]+)"/gm;
// import("x"), vi.mock("x"), vi.importActual("x"), vi.doMock("x")
const DYNAMIC =
  /\b(?:import|vi\.(?:mock|importActual|doMock))\s*\(\s*"([^"]+)"/g;

describe("import style", () => {
  it("relative imports stay inside their unit; cross-unit imports use @/ or @@/", () => {
    const offenders: string[] = [];
    const files = [...trackedFiles("src"), ...trackedFiles("test")].filter(
      (f) => /\.(ts|svelte)$/.test(f),
    );
    for (const file of files) {
      const text = fs.readFileSync(path.join(root, file), "utf8");
      const specs = [...text.matchAll(STATIC), ...text.matchAll(DYNAMIC)];
      for (const m of specs) {
        const spec = m[1] as string;
        if (!spec.startsWith(".")) continue;
        const target = path.posix.join(path.posix.dirname(file), spec);
        if (leavesUnit(file, target)) offenders.push(`${file}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
