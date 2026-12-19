import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { toneFromColour } from "../src/tracker/tone";

// The homepage demo panel is an illustration: its colours must be what the extension renders.
const root = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const siteCss = read("site/home.css");
const uiCss = read("src/content/ui.css");
const styleCss = read("src/content/style.css");
const norm = (v: string | undefined) =>
  (v ?? "")
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .trim();

/** Declarations of the first rule whose selector is exactly `selector`, after `from`. */
function block(css: string, selector: string, from = 0): string {
  const re = new RegExp(
    `(^|\\n)\\s*${selector.replace(/[.()[\]:"]/g, "\\$&")}\\s*{([^}]*)}`,
  );
  return re.exec(css.slice(from))?.[2] ?? "";
}

const demoLight = block(siteCss, ".demo");
const dark = siteCss.indexOf("@media (prefers-color-scheme: dark)");
const demoDark = block(siteCss, ".demo", dark);

const prop = (b: string, name: string) =>
  norm(new RegExp(`--${name}:\\s*([^;]+);`).exec(b)?.[1]);

describe("site demo colours", () => {
  it("has a light and a dark set", () => {
    expect(demoLight).toContain("--demo-ip-bg");
    expect(demoDark).toContain("--demo-ip-bg");
  });

  for (const [key, colour] of [
    ["ip", "#D9EAD3"],
    ["sv", "#FFF2CC"],
  ] as const) {
    it(`${key} chip colours are toneFromColour("${colour}")`, () => {
      const tone = toneFromColour(colour);
      expect(tone).not.toBeNull();
      for (const [theme, b] of [
        ["light", demoLight],
        ["dark", demoDark],
      ] as const)
        for (const part of ["bg", "ink", "dot"] as const)
          expect(
            prop(b, `demo-${key}-${part}`),
            `${key} ${theme} ${part}`,
          ).toBe(tone?.[theme][part]);
    });
  }

  it("chip-fg and chip-line are the extension's", () => {
    const uiLight = block(uiCss, ":host");
    const uiDark = block(uiCss, ':host([data-sh-theme="dark"])');
    for (const name of ["chip-fg", "chip-line"]) {
      expect(prop(demoLight, `demo-${name}`)).toBe(prop(uiLight, name));
      expect(prop(demoDark, `demo-${name}`)).toBe(prop(uiDark, name));
    }
    expect(prop(uiLight, "chip-fg")).not.toBe("");
  });

  it("the fresh ground is the extension's", () => {
    const light = /\.sh-fresh\s*{\s*background-color:\s*(#[0-9a-f]{6})/i.exec(
      styleCss,
    )?.[1];
    const darkGround =
      /\.sh-dark \.sh-fresh\s*{\s*background-color:\s*(#[0-9a-f]{6})/i.exec(
        styleCss,
      )?.[1];
    expect(light).toBeDefined();
    expect(prop(demoLight, "demo-fresh")).toBe(light);
    expect(prop(demoDark, "demo-fresh")).toBe(darkGround);
  });
});

describe("site demo chips", () => {
  it("stay on one line, with the details clipped and faded at the right edge", () => {
    expect(block(siteCss, ".chip")).toMatch(/white-space:\s*nowrap/);
    expect(block(siteCss, ".chip-status")).toMatch(/flex:\s*none/);
    const details = block(siteCss, ".chip-details");
    expect(details).toMatch(/min-width:\s*0/);
    expect(details).toMatch(/overflow:\s*hidden/);
    expect(details).toMatch(/mask-image:\s*linear-gradient\(\s*to right/);
  });

  it("the panel is an illustration: a figure with a hidden caption and hidden cards", () => {
    const doc = read("site/index.html");
    expect(doc).toMatch(/<figure class="demo">/);
    expect(doc).toMatch(/<figcaption class="sr-only">/);
    expect(doc.match(/class="job[^"]*" aria-hidden="true"/g)?.length).toBe(4);
  });
});
