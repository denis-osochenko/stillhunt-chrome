import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { findStyleViolations } from "@@/tools/style-rules";

// branding.md §4: UI styles use design tokens; tokens.css and fonts.css define them.
const root = path.resolve(__dirname, "../..");
const uiDir = path.join(root, "src/ui");
const EXEMPT = new Set(["src/ui/styles/tokens.css", "src/ui/styles/fonts.css"]);

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

// The website and the Picker page share the same tokens (never their built output).
const extra = [
  ...walk(path.join(root, "site")),
  ...walk(path.join(root, "picker")),
]
  .map((f) => path.relative(root, f).split(path.sep).join("/"))
  .filter(
    (f) =>
      f.endsWith(".css") &&
      !f.startsWith("site/dist/") &&
      !f.startsWith("picker/dist/") &&
      !f.includes("node_modules/"),
  );

const files = [...walk(uiDir), ...extra.map((f) => path.join(root, f))]
  .map((f) => path.relative(root, f).split(path.sep).join("/"))
  .filter((f) => /\.(svelte|css)$/.test(f) && !EXEMPT.has(f))
  .sort();

describe("style guard", () => {
  it("finds the UI style sources", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("covers the website and the Picker page stylesheets", () => {
    expect(files).toContain("site/site.css");
    expect(files).toContain("picker/src/picker.css");
  });

  for (const file of files) {
    it(`${file} has no style violations`, () => {
      const violations = findStyleViolations(
        file,
        fs.readFileSync(path.join(root, file), "utf8"),
      );
      expect(
        violations,
        violations
          .map((v) => `${file}:${v.line} ${v.rule} ${v.text}`)
          .join("\n"),
      ).toEqual([]);
    });
  }
});
