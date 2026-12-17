import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast } from "../../test/helpers/contrast";

const tokens = readFileSync("src/ui/styles/tokens.css", "utf8");
const base = readFileSync("src/ui/styles/base.css", "utf8");
const components = readFileSync("src/ui/styles/components.css", "utf8");
const css = tokens + base + components;
const fonts = readFileSync("src/ui/styles/fonts.css", "utf8");
const branding = readFileSync("docs/branding.md", "utf8");

/** `brand-*` tokens and hex values from the Brand colors table of branding.md. */
function brandTokens(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of branding.matchAll(
    /\|\s*`(brand-[a-z]+)`\s*\|\s*`(#[0-9A-Fa-f]{6})`/g,
  ))
    out.set(must(m[1]), must(m[2]).toLowerCase());
  return out;
}

const varIn = (block: string, name: string) =>
  new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1];
const light = css.slice(0, css.indexOf(':root[data-theme="dark"]'));
const dark = /:root\[data-theme="dark"\]\s*{([\s\S]*?)\n}/.exec(css)?.[1] ?? "";

describe("options theme", () => {
  it("defines every brand colour with the value from branding.md", () => {
    const tokens = brandTokens();
    expect(tokens.size).toBe(6);
    for (const [name, hex] of tokens)
      expect(css).toContain(`--sh-${name.replace("brand-", "")}: ${hex};`);
  });

  it("matches the Extension page colors table in branding.md", () => {
    const rows = new Map<string, [string, string]>();
    for (const m of branding.matchAll(
      /^\| ([^|]+?) \| `(#[0-9A-Fa-f]{6})`[^|]*\| `(#[0-9A-Fa-f]{6})`[^|]*\|$/gm,
    ))
      rows.set(must(m[1]), [
        must(m[2]).toLowerCase(),
        must(m[3]).toLowerCase(),
      ]);
    const roles: [string, string][] = [
      ["Body text", "sh-text"],
      ["Secondary text", "sh-muted"],
      ["Field labels", "sh-label"],
    ];
    for (const [role, v] of roles) {
      expect(rows.get(role), role).toEqual([
        must(varIn(light, v)),
        must(varIn(dark, v)),
      ]);
    }
    expect(rows.get("Error messages")).toEqual([
      must(varIn(light, "sh-alert")),
      must(varIn(dark, "sh-alert")),
    ]);
    const brand = brandTokens();
    expect(rows.get("Background")).toEqual([
      must(brand.get("brand-fog")),
      must(brand.get("brand-night")),
    ]);
    const [lightHeading, darkHeading] = must(
      rows.get("Headings, primary buttons")?.join(" "),
    ).split(" ");
    expect(lightHeading).toBe(brand.get("brand-ink"));
    expect(varIn(light, "sh-heading")).toBe(lightHeading);
    expect(varIn(dark, "sh-heading")).toBe(darkHeading);
    expect(varIn(light, "sh-primary-bg")).toBe(lightHeading);
    expect(varIn(dark, "sh-primary-bg")).toBe(darkHeading);
  });

  it("has a dark theme and respects reduced motion", () => {
    expect(light).toContain("--sh-bg: var(--sh-fog)");
    expect(dark).toContain("--sh-bg: var(--sh-night)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("keeps text roles at WCAG AA (4.5:1) on page and surface in both themes", () => {
    const roles = ["sh-text", "sh-muted", "sh-label", "sh-alert", "sh-heading"];
    const brand = brandTokens();
    for (const [theme, block, page] of [
      ["light", light, must(brand.get("brand-fog"))],
      ["dark", dark, must(brand.get("brand-night"))],
    ] as const)
      for (const [bgName, bg] of [
        ["sh-bg", page],
        ["sh-surface", must(varIn(block, "sh-surface"))],
      ] as const)
        for (const v of roles)
          expect(
            contrast(must(varIn(block, v)), bg),
            `${theme} ${v} on ${bgName}`,
          ).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps notice text and tone ink at AA on their backgrounds (light)", () => {
    expect(
      contrast(
        must(varIn(light, "sh-notice-text")),
        must(varIn(light, "sh-notice-bg")),
      ),
    ).toBeGreaterThanOrEqual(4.5);
    for (const tone of ["quiet", "progress", "offer", "closed"])
      expect(
        contrast(
          must(varIn(light, `sh-tone-${tone}-ink`)),
          must(varIn(light, `sh-tone-${tone}-bg`)),
        ),
        tone,
      ).toBeGreaterThanOrEqual(4.5);
  });

  it("bundles exactly the three latin woff2 files of the page font", () => {
    const files = [...fonts.matchAll(/files\/([a-z0-9-]+\.[a-z0-9]+)"/g)].map(
      (m) => m[1],
    );
    expect(files.sort()).toEqual(
      [400, 600, 700].map(
        (w) => `atkinson-hyperlegible-next-latin-${w}-normal.woff2`,
      ),
    );
    expect(fonts.match(/font-display: block;/g)).toHaveLength(3);
    expect(tokens).toContain('"Atkinson Hyperlegible Next"');
  });

  it("replaces the native select arrow with a themed chevron", () => {
    const rule = [...css.matchAll(/\nselect\s*{([^}]*)}/g)]
      .map((m) => m[1])
      .join("");
    expect(rule).toContain("appearance: none");
    expect(rule).toContain("var(--sh-muted)");
    expect(rule).toMatch(/padding-right: var\(--sh-space-\d\)/);
  });

  it("shows a --sh-focus outline for keyboard focus", () => {
    expect(css).toMatch(
      /:focus-visible\s*{[^}]*outline:\s*2px solid var\(--sh-focus\)/,
    );
  });

  it("is loaded by the options page", () => {
    expect(readFileSync("src/entrypoints/options/main.ts", "utf8")).toContain(
      'import "../../ui/styles/index.css";',
    );
    expect(
      readFileSync("src/entrypoints/options/index.html", "utf8"),
    ).not.toContain("<style");
  });
});

describe("empty live regions", () => {
  it("draw no box: the :empty rule resets every box property [role=alert] sets", () => {
    const rule =
      /\[role="alert"\]:empty\s*{([^}]*)}/.exec(components)?.[1] ?? "";
    expect(rule).toMatch(/padding:\s*0;/);
    expect(rule).toMatch(/border:\s*0;/);
    expect(rule).toMatch(/background:\s*none;/);
    expect(rule).toMatch(/margin:\s*0;/);
  });

  it("draw no focus ring on script-focused elements (tabindex=-1)", () => {
    expect(base).toMatch(
      /\[tabindex="-1"\]:focus-visible\s*{[^}]*outline:\s*none;/,
    );
  });
});

describe("split stylesheet", () => {
  it("every --sh-* used in base.css or components.css is declared in tokens.css", () => {
    const used = new Set(
      [...(base + components).matchAll(/var\(--sh-[a-z0-9-]+/g)].map((m) =>
        m[0].slice(4),
      ),
    );
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) expect(tokens, name).toContain(`${name}:`);
  });
});

function must(v: string | undefined): string {
  expect(v).toBeDefined();
  return v as string;
}
