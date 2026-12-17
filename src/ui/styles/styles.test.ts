import { readFileSync, readdirSync } from "node:fs";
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

describe("status colours", () => {
  it("are used only by the status pill and dot, never by icons or other parts", () => {
    const users = readdirSync("src/ui", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(svelte|css)$/.test(f))
      .map((f) => `src/ui/${f}`)
      .filter((p) => readFileSync(p, "utf8").includes("--sh-tone-"));
    expect(users.sort()).toEqual([
      "src/ui/styles/components.css",
      "src/ui/styles/tokens.css",
    ]);
  });
});

describe("disabled quiet button", () => {
  const css = readFileSync("src/ui/styles/components.css", "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const rule = (sel: string) =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => m[1]?.split(",").some((s) => s.trim() === sel))
      .map((m) => m[2] ?? "")
      .join("\n");

  it("stays transparent with no box, only its text dims", () => {
    const r = rule("button.quiet:disabled");
    expect(r).toMatch(/background:\s*transparent/);
    expect(r).toMatch(/border-color:\s*transparent/);
    expect(r).toMatch(/color:\s*var\(--sh-disabled-text\)/);
    expect(r).not.toMatch(/var\(--sh-disabled-bg\)/);
  });
});
