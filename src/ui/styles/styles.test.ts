import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findStyleViolations } from "../../../tools/style-rules";

describe("shared stylesheets", () => {
  for (const file of ["base.css", "components.css"])
    it(`${file} takes every value from tokens`, () => {
      const path = `src/ui/styles/${file}`;
      expect(findStyleViolations(path, readFileSync(path, "utf8"))).toEqual([]);
    });
});

describe("alert messages", () => {
  const base = readFileSync("src/ui/styles/base.css", "utf8");
  const rule = /\n\[role="alert"\]\s*{([^}]*)}/.exec(base)?.[1] ?? "";

  it("look like a notice: thin border all round, rounded corners, no left bar", () => {
    expect(rule).not.toMatch(/border-left/);
    expect(rule).toMatch(/border:\s*1px solid var\(--sh-notice-line\)/);
    expect(rule).toMatch(/border-radius:\s*var\(--sh-radius-lg\)/);
    expect(rule).toMatch(/color:\s*var\(--sh-notice-text\)/);
  });
});
