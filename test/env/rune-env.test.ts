import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { trackedFiles } from "../helpers/source-files";

const root = path.resolve(__dirname, "../..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

/** Rune modules (`*.svelte.ts`) a test imports for their code, not only for types. */
function runeImports(testFile: string, source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(
    /^import\s+(type\s+)?[^;]*?from\s+"(\.[^"]*\.svelte)";/gms,
  )) {
    if (m[1]) continue;
    const file = path.posix.join(path.posix.dirname(testFile), `${m[2]}.ts`);
    if (fs.existsSync(path.join(root, file))) found.push(file);
  }
  return found;
}

const REACTIVE = /\$effect|\$derived/;

const tests = ["src", "picker"]
  .flatMap((dir) => trackedFiles(dir))
  .filter((f) => f.endsWith(".test.ts"));

describe("rune modules under test", () => {
  it("finds tests that import rune modules", () => {
    expect(
      tests.filter((f) => runeImports(f, read(f)).length > 0).length,
    ).toBeGreaterThan(5);
  });

  it("a test of a rune module with $effect or $derived runs on happy-dom: in Node Svelte compiles runes for the server and effects never run", () => {
    const wrong = tests.flatMap((f) => {
      const source = read(f);
      if (source.startsWith("// @vitest-environment happy-dom")) return [];
      return runeImports(f, source)
        .filter((mod) => REACTIVE.test(read(mod)))
        .map((mod) => `${f} imports ${mod}`);
    });
    expect(wrong).toEqual([]);
  });

  it("the import scan sees a value import and skips a type-only import", () => {
    const dir = "src/ui/popup/x.test.ts";
    expect(
      runeImports(dir, 'import { createPopup } from "./controller.svelte";\n'),
    ).toEqual(["src/ui/popup/controller.svelte.ts"]);
    expect(
      runeImports(
        dir,
        'import type { PopupController } from "./controller.svelte";\n',
      ),
    ).toEqual([]);
  });
});
