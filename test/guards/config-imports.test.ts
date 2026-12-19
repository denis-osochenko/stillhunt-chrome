import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(full);
    return /\.(ts|svelte)$/.test(e.name) ? [full] : [];
  });

// Importing a vitest/wxt config from a test runs WxtVitest(), whose async module
// loading outlives the test and fails CI with EnvironmentTeardownError.
describe("config imports stay out of tests and sources", () => {
  const forbidden =
    /\b(?:from|import)\s*\(?\s*["'][^"']*\/(?:vitest\.config|vitest\.live\.config|wxt\.config)(?:\.ts)?["']/;

  it("no file under test/, src/, site/ or tools/ imports a vitest or wxt config", () => {
    const offenders = ["test", "src", "tools", "site"]
      .flatMap((d) => walk(path.join(root, d)))
      .filter((f) => path.resolve(f) !== path.resolve(__filename))
      .filter((f) => forbidden.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
  });

  it("vitest.include.ts has no import statements", () => {
    const text = fs.readFileSync(path.join(root, "vitest.include.ts"), "utf8");
    expect(text).not.toMatch(/^\s*import\b/m);
    expect(text).not.toMatch(/\bimport\s*\(|\brequire\s*\(/);
  });
});
