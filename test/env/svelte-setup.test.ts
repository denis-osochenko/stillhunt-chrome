import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { trackedFiles } from "../helpers/source-files";

const root = path.resolve(__dirname, "../..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

function testFiles(dir: string): string[] {
  return trackedFiles(dir).filter((f) => f.endsWith(".test.ts"));
}

// Vitest runs with isolate: false, so test files share one module cache per
// worker. A side-effect setup import inside a test file registers its hooks
// only in the first file that loads it; later files would keep rendered
// components in the DOM. Cleanup must come from a config setup file, which
// runs for every file: svelteTesting's auto-cleanup.
describe("@testing-library/svelte setup with shared workers", () => {
  const config = read("vitest.config.ts");

  it("vitest.config.ts reuses workers and keeps auto-cleanup on", () => {
    expect(config).toContain("isolate: false");
    expect(config).toContain("svelteTesting()");
    expect(config).not.toContain("autoCleanup: false");
  });

  it("no test file imports the setup itself", () => {
    const offenders = ["src", "test", "tools", "picker", "site"]
      .filter((d) => fs.existsSync(path.join(root, d)))
      .flatMap(testFiles)
      .filter((f) => f !== path.join("test", "env", "svelte-setup.test.ts"))
      .filter((f) =>
        read(f).includes('import "@testing-library/svelte/vitest"'),
      );
    expect(offenders).toEqual([]);
  });
});
