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

describe("page-wide element rules", () => {
  const base = readFileSync("src/ui/styles/base.css", "utf8");
  const selectors = [...base.matchAll(/(?:^|})\s*([^{}@]+){/g)].map((m) =>
    (m[1] ?? "").replace(/\s+/g, " ").trim(),
  );

  it("base.css has no rule for adjacent buttons: a row of buttons gets its gap from its container", () => {
    expect(selectors.filter((s) => /button\s*\+\s*button/.test(s))).toEqual([]);
  });

  it("base.css has no rule for a section under main: a section styles itself", () => {
    expect(selectors.filter((s) => /main\s*>\s*section/.test(s))).toEqual([]);
  });
});

describe("z-index layers", () => {
  const source = readFileSync("src/ui/styles/tokens.css", "utf8");
  const value = (name: string) =>
    Number(new RegExp(`--sh-z-${name}:\\s*(\\d+)\\s*;`).exec(source)?.[1]);

  it("exist in strictly increasing order: panel < raised < popover < top", () => {
    const layers = ["panel", "raised", "popover", "top"].map(value);
    expect(layers.every(Number.isFinite)).toBe(true);
    for (let i = 1; i < layers.length; i++) {
      const prev = layers[i - 1];
      const next = layers[i];
      expect(prev !== undefined && next !== undefined && prev < next).toBe(
        true,
      );
    }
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

describe("disabled buttons", () => {
  const strip = (f: string) =>
    readFileSync(`src/ui/styles/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = (css: string) =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({
      sel: (m[1] ?? "").trim(),
      body: m[2] ?? "",
    }));
  const base = rules(strip("base.css"));
  const components = rules(strip("components.css"));

  it("keep their own shape and colours and only fade", () => {
    const r = base.find((x) => x.sel === "button:disabled")?.body ?? "";
    expect(r).toMatch(/opacity:\s*var\(--sh-disabled-opacity\)/);
    expect(r).not.toMatch(/background|border-color|color:/);
  });

  it("are never repainted by a variant (primary, quiet, danger)", () => {
    const repaint = components.filter(
      (x) =>
        /button[^,]*(?<!not\():disabled/.test(x.sel) &&
        /background|border-color|color:/.test(x.body),
    );
    expect(repaint.map((x) => x.sel)).toEqual([]);
  });
});

describe("radio option text", () => {
  const components = readFileSync("src/ui/styles/components.css", "utf8");
  const rule = /\n\.option\s*{([^}]*)}/.exec(components)?.[1] ?? "";

  it("stacks the example under the option name on every page, not run together on one line", () => {
    expect(rule).toMatch(/display:\s*grid/);
    expect(rule).toMatch(/gap:\s*var\(--sh-space-1\)/);
  });

  it("comes from the shared stylesheet only, so no page has to repeat it", () => {
    const scoped = readdirSync("src/ui", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".svelte"))
      .filter((f) =>
        /<style[\s\S]*\n\s*\.option\s*{/.test(
          readFileSync(`src/ui/${f}`, "utf8"),
        ),
      );
    expect(scoped).toEqual([]);
  });
});
