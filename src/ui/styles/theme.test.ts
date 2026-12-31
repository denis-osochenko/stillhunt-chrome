import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast } from "@@/test/helpers/contrast";

const tokens = readFileSync("src/ui/styles/tokens.css", "utf8");
const base = readFileSync("src/ui/styles/base.css", "utf8");
const components = readFileSync("src/ui/styles/components.css", "utf8");
const brandBar = readFileSync("src/ui/kit/BrandBar.svelte", "utf8");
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

  it("follows the OS in a page with no data-theme, with the same values as the dark theme", () => {
    const os =
      /@media \(prefers-color-scheme: dark\)\s*{\s*:root:not\(\[data-theme\]\)\s*{([\s\S]*?)\n {2}}\n}/.exec(
        tokens,
      )?.[1] ?? "";
    const lines = (block: string) =>
      block
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
    expect(lines(os).length).toBeGreaterThan(10);
    expect(lines(os)).toEqual(lines(dark));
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

  it("keeps notice text and tone ink at AA on their backgrounds in both themes", () => {
    for (const [theme, block] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const page = themeHex(theme, "sh-bg");
      expect(
        contrast(
          themeHex(theme, "sh-notice-text"),
          blend(themeValue(theme, "sh-notice-bg"), page),
        ),
        `${theme} notice`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const tone of ["quiet"])
        expect(
          contrast(
            themeHex(theme, `sh-tone-${tone}-ink`),
            blend(themeValue(theme, `sh-tone-${tone}-bg`), page),
          ),
          `${theme} ${tone}`,
        ).toBeGreaterThanOrEqual(4.5);
      expect(block.length).toBeGreaterThan(0);
    }
  });

  it("colours pills and dots from the sheet tone's custom properties, light and dark, with a neutral fallback", () => {
    expect(css).not.toMatch(/sh-tone-(progress|offer|closed)/);
    for (const sel of [".sh-pill", ".sh-dot"]) {
      expect(components).toContain(`:root[data-theme="dark"] ${sel}`);
    }
    expect(components).toContain(
      "background: var(--tone-bg-light, var(--sh-tone-quiet-bg))",
    );
    expect(components).toContain(
      "background: var(--tone-bg-dark, var(--sh-tone-quiet-bg))",
    );
    expect(components).toContain(
      "color: var(--tone-ink-dark, var(--sh-tone-quiet-ink))",
    );
    expect(components).toContain(
      "background: var(--tone-dot-dark, var(--sh-tone-quiet-dot))",
    );
  });

  it("draws field borders at 3:1 against the field and the page (WCAG 1.4.11)", () => {
    for (const theme of ["light", "dark"] as const)
      for (const ground of ["sh-field", "sh-bg", "sh-surface"])
        expect(
          contrast(themeHex(theme, "sh-field-line"), themeHex(theme, ground)),
          `${theme} field-line on ${ground}`,
        ).toBeGreaterThanOrEqual(3);
  });

  it("keeps the keyboard focus outline in the brand bar at 3:1 against the bar", () => {
    const override =
      /\.bar :global\(:focus-visible\)\s*{[^}]*outline-color:\s*var\(--(sh-[a-z-]+)\)/.exec(
        brandBar,
      )?.[1];
    for (const theme of ["light", "dark"] as const)
      expect(
        contrast(
          themeHex(theme, override ?? "sh-focus"),
          themeHex(theme, "sh-bar"),
        ),
        `${theme} bar focus`,
      ).toBeGreaterThanOrEqual(3);
  });

  it("keeps the popup's details band at AA: its texts, a button on its tint and a copied button", () => {
    const band = readFileSync("src/ui/popup/DetailsBand.svelte", "utf8");
    expect(band).toMatch(
      /\.details :global\(:focus-visible\)\s*{\s*outline-color: var\(--sh-bar-text\)/,
    );
    const tint = must(
      /--inset: color-mix\(in srgb, var\(--sh-bar-text\) (\d+)%, transparent\)/.exec(
        components,
      )?.[1],
    );
    for (const theme of ["light", "dark"] as const) {
      const hex = (name: string) => themeHex(theme, name);
      const [r, g, b] = [1, 3, 5].map((i) =>
        parseInt(hex("sh-bar-text").slice(i, i + 2), 16),
      );
      const button = blend(`rgb(${r} ${g} ${b} / ${tint}%)`, hex("sh-bar"));
      for (const [what, ink, ground] of [
        ["text", hex("sh-bar-text"), hex("sh-bar")],
        ["muted text", hex("sh-bar-muted"), hex("sh-bar")],
        ["button", hex("sh-bar-text"), button],
        ["copied button", hex("sh-ink"), hex("sh-paper")],
      ] as const)
        expect(
          contrast(ink, ground),
          `${theme} ${what}`,
        ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("gives .sh-notice no margin of its own, so [role=alert] margins do not leak in", () => {
    expect(/\.sh-notice\s*{([^}]*)}/.exec(components)?.[1] ?? "").toMatch(
      /margin:\s*0;/,
    );
  });

  it("defines one focus-ring token and one sr-only utility, and no unused aliases", () => {
    expect(tokens).toContain(
      "--sh-focus-ring: 0 0 0 3px var(--sh-focus-halo);",
    );
    expect(base).toContain("var(--sh-focus-ring)");
    expect(components).toMatch(
      /\.sr-only\s*{[^}]*clip-path: inset\(50%\)[^}]*white-space: nowrap/,
    );
    expect(tokens).not.toContain("--sh-chip");
    expect(tokens).not.toContain("--sh-alert-bg");
  });

  it("no component restyles .sr-only or draws its own status dot", () => {
    for (const path of [
      "src/ui/popup/Popup.svelte",
      "src/ui/job-form/JobForm.svelte",
      "src/ui/settings/sections/StatusModeSection.svelte",
      "src/ui/settings/sections/LabelsSection.svelte",
    ]) {
      const src = readFileSync(path, "utf8");
      expect(src, path).not.toMatch(/\.sr-only\s*{/);
      expect(src, path).not.toMatch(/\.(dot|swatch)\.(progress|offer|closed)/);
    }
  });

  it("draws radios from tokens and styles the placeholder", () => {
    const radio = /input\[type="radio"\]\s*{([^}]*)}/.exec(base)?.[1] ?? "";
    expect(radio).toContain("appearance: none");
    expect(radio).toContain("var(--sh-field-line)");
    expect(radio).toContain("var(--sh-field)");
    expect(base).toMatch(
      /input\[type="radio"\]:checked\s*{[^}]*var\(--sh-focus\)/,
    );
    expect(base).toMatch(
      /::placeholder\s*{[^}]*var\(--sh-muted\)[^}]*opacity: 1/,
    );
    for (const theme of ["light", "dark"] as const)
      expect(
        contrast(themeHex(theme, "sh-muted"), themeHex(theme, "sh-field")),
        theme,
      ).toBeGreaterThanOrEqual(4.5);
  });

  it("bundles the latin and latin-ext woff2 files of the page font, each for the characters its package names", () => {
    const faces = (sheet: string) =>
      [...sheet.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body = ""]) => ({
        file: /files\/([a-z0-9-]+\.woff2)/.exec(body)?.[1],
        weight: /font-weight: (\d+);/.exec(body)?.[1],
        range: /unicode-range:([^;]*);/.exec(body)?.[1]?.match(/U\+[\dA-F-]+/g),
      }));
    const ofPackage = (name: string) =>
      faces(
        readFileSync(
          `node_modules/@fontsource/atkinson-hyperlegible-next/${name}.css`,
          "utf8",
        ),
      );
    // The later face wins where the ranges overlap (the space): latin comes last, so latin-ext loads only for its own letters.
    expect(faces(fonts)).toEqual(
      ["latin-ext", "latin"].flatMap((subset) =>
        [400, 600, 700].flatMap((w) => ofPackage(`${subset}-${w}`)),
      ),
    );
    expect(fonts.match(/font-display: block;/g)).toHaveLength(6);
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

  it("is loaded by the options page", () => {
    expect(readFileSync("src/entrypoints/options/main.ts", "utf8")).toContain(
      'import "@/ui/styles/index.css";',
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

const blocks = { light, dark } as const;
/** A token's value in a theme; dark falls back to the light value. */
function themeValue(theme: "light" | "dark", name: string): string {
  const re = new RegExp(`--${name}:\\s*([^;]+);`);
  const v = re.exec(blocks[theme])?.[1] ?? re.exec(light)?.[1];
  return must(v).trim();
}
/** A token's #rrggbb value in a theme. */
function themeHex(theme: "light" | "dark", name: string): string {
  const v = themeValue(theme, name);
  const alias = /^var\(--([a-z-]+)\)$/.exec(v);
  if (alias) return themeHex(theme, must(alias[1]));
  return v;
}
/** Composite an #rrggbb or rgb(r g b / a%) colour over a #rrggbb ground. */
function blend(value: string, ground: string): string {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)$/.exec(value);
  if (!m) return value;
  const a = Number(m[4]) / 100;
  return (
    "#" +
    [1, 2, 3]
      .map((i) => {
        const g = parseInt(ground.slice(i * 2 - 1, i * 2 + 1), 16);
        return Math.round(Number(m[i]) * a + g * (1 - a))
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

function must(v: string | undefined): string {
  expect(v).toBeDefined();
  return v as string;
}
