import { describe, expect, it } from "vitest";
import { findStyleViolations } from "./style-rules";

function css(body: string) {
  return findStyleViolations("a.css", `.card {\n${body}\n}`);
}

describe("colour rule", () => {
  it("flags hex colours", () => {
    expect(css("  color: #fff;")).toEqual([
      { line: 2, rule: "colour", text: "color: #fff" },
    ]);
  });

  it("flags rgb and hsl functions", () => {
    expect(css("  background: rgb(255, 0, 0);").map((v) => v.rule)).toEqual([
      "colour",
    ]);
    expect(css("  background: hsla(0, 0%, 0%, 0.5);")).toHaveLength(1);
  });

  it("flags named colour words", () => {
    expect(css("  border: 1px solid red;")).toHaveLength(1);
    expect(css("  fill: white;")).toHaveLength(1);
  });

  it("flags hex inside a var() fallback", () => {
    expect(css("  color: var(--sh-fg, #fff);")).toEqual([
      { line: 2, rule: "colour", text: "color: var(--sh-fg, #fff)" },
    ]);
  });

  it("accepts tokens and neutral keywords", () => {
    expect(
      css(
        "  color: var(--sh-fg);\n  background: transparent;\n  border: 1px solid currentColor;",
      ),
    ).toEqual([]);
  });
});

describe("font-size rule", () => {
  it("flags px, rem, em and %", () => {
    for (const value of ["14px", "0.875rem", "1em", "90%"])
      expect(css(`  font-size: ${value};`).map((v) => v.rule)).toEqual([
        "font-size",
      ]);
  });

  it("accepts inherit and one text token", () => {
    expect(
      css("  font-size: inherit;\n  font-size: var(--sh-text-sm);"),
    ).toEqual([]);
  });
});

describe("font-weight rule", () => {
  it("flags numeric and named weights", () => {
    expect(css("  font-weight: 700;").map((v) => v.rule)).toEqual([
      "font-weight",
    ]);
    expect(css("  font-weight: bold;")).toHaveLength(1);
  });

  it("accepts inherit and weight tokens", () => {
    expect(
      css("  font-weight: inherit;\n  font-weight: var(--sh-weight-bold);"),
    ).toEqual([]);
  });
});

describe("spacing rule", () => {
  it("flags raw lengths", () => {
    expect(css("  padding: 12px;")).toEqual([
      { line: 2, rule: "spacing", text: "padding: 12px" },
    ]);
    expect(css("  margin: 0 1rem;")).toHaveLength(1);
    expect(css("  gap: var(--other);")).toHaveLength(1);
  });

  it("accepts zeros, auto, percentages and space tokens", () => {
    expect(
      css(
        "  margin: 0 auto;\n  padding: var(--sh-space-3);\n  top: 50%;\n  inset: 0;\n  row-gap: var(--sh-space-1);",
      ),
    ).toEqual([]);
  });

  it("accepts calc with negative space tokens", () => {
    expect(css("  margin: calc(-1 * var(--sh-space-2));")).toEqual([]);
  });

  it("flags lengths inside calc", () => {
    expect(css("  padding: calc(4px + var(--sh-space-2));")).toHaveLength(1);
  });
});

describe("radius rule", () => {
  it("flags raw lengths", () => {
    expect(css("  border-radius: 4px;")).toEqual([
      { line: 2, rule: "radius", text: "border-radius: 4px" },
    ]);
    expect(css("  border-top-left-radius: 8px;")).toHaveLength(1);
  });

  it("accepts 0, 50% and radius tokens", () => {
    expect(
      css(
        "  border-radius: var(--sh-radius-sm);\n  border-radius: 50%;\n  border-bottom-right-radius: 0;",
      ),
    ).toEqual([]);
  });
});

describe("z-index rule", () => {
  it("flags raw stacking values", () => {
    expect(css("  z-index: 20;")).toEqual([
      { line: 2, rule: "z-index", text: "z-index: 20" },
    ]);
    expect(css("  z-index: auto;")).toHaveLength(1);
  });

  it("accepts z-layer tokens only", () => {
    expect(
      css(
        "  z-index: var(--sh-z-panel);\n  z-index: var(--sh-z-top);\n  position: relative;",
      ),
    ).toEqual([]);
  });
});

describe("font shorthand", () => {
  it("flags lengths and bare weights outside var()", () => {
    expect(
      css("  font: 600 14px system-ui;")
        .map((v) => v.rule)
        .sort(),
    ).toEqual(["font-size", "font-weight"]);
    expect(
      css("  font: bold 1rem serif;")
        .map((v) => v.rule)
        .sort(),
    ).toEqual(["font-size", "font-weight"]);
    expect(css("  font: 12pt/1.4 Georgia;")).toHaveLength(1);
  });

  it("accepts inherit, tokens and plain families", () => {
    expect(
      css(
        "  font: inherit;\n" +
          "  font: var(--sh-weight-bold) var(--sh-text-md)/1.5 var(--sh-font);\n" +
          "  font: var(--sh-text-md) system-ui;",
      ),
    ).toEqual([]);
  });
});

describe("source handling", () => {
  it("reports original line numbers inside svelte style blocks", () => {
    const src = [
      "<script>let x = 1;</script>",
      '<div class="card"></div>',
      "<style>",
      "  .card {",
      "    color: red;",
      "  }",
      "</style>",
    ].join("\n");
    expect(findStyleViolations("card.svelte", src)).toEqual([
      { line: 5, rule: "colour", text: "color: red" },
    ]);
  });

  it("checks static style attributes", () => {
    const src = '<div style="color: #fff; padding: 12px"></div>';
    expect(findStyleViolations("card.svelte", src)).toEqual([
      { line: 1, rule: "colour", text: "color: #fff" },
      { line: 1, rule: "spacing", text: "padding: 12px" },
    ]);
  });

  it("skips dynamic style bindings", () => {
    expect(findStyleViolations("a.svelte", '<div style="{x}"></div>')).toEqual(
      [],
    );
    expect(
      findStyleViolations("a.svelte", '<div style="color: {c}"></div>'),
    ).toEqual([]);
  });

  it("skips style: directives", () => {
    expect(
      findStyleViolations("a.svelte", "<div style:color={c}></div>"),
    ).toEqual([]);
  });

  it("ignores declarations inside comments", () => {
    expect(
      css("  /* color: #fff; padding: 12px */\n  color: var(--sh-fg);"),
    ).toEqual([]);
  });

  it("honours style-ok exemptions on the same line", () => {
    expect(css("  color: #fff; /* style-ok: legacy hero gradient */")).toEqual(
      [],
    );
    expect(
      css("  color: #fff;\n  border: 2px solid red; /* style-ok */"),
    ).toEqual([{ line: 2, rule: "colour", text: "color: #fff" }]);
  });

  it("never flags custom property declarations", () => {
    expect(
      findStyleViolations(
        "a.css",
        ":root {\n  --sh-fg: #fff;\n  --sh-space-2: 8px;\n}",
      ),
    ).toEqual([]);
  });

  it("returns nothing for other file types", () => {
    expect(findStyleViolations("a.ts", "color: #fff")).toEqual([]);
  });
});

describe("single-quoted style attributes", () => {
  it("scans style='...' like style=\"...\"", () => {
    const src = "<div style='color: #fff; padding: 12px'></div>";
    expect(findStyleViolations("card.svelte", src)).toEqual([
      { line: 1, rule: "colour", text: "color: #fff" },
      { line: 1, rule: "spacing", text: "padding: 12px" },
    ]);
  });

  it("skips dynamic and tokenised single-quoted values", () => {
    expect(
      findStyleViolations("a.svelte", "<div style='color: {c}'></div>"),
    ).toEqual([]);
    expect(
      findStyleViolations(
        "a.svelte",
        "<div style='color: var(--sh-fg)'></div>",
      ),
    ).toEqual([]);
  });
});

describe("style directives", () => {
  it("treats literal directive values as declarations", () => {
    const src = [
      "<div",
      '  style:color="#fff"',
      '  style:font-size="14px"',
      "  style:padding='12px'",
      "></div>",
    ].join("\n");
    expect(findStyleViolations("card.svelte", src)).toEqual([
      { line: 2, rule: "colour", text: "color: #fff" },
      { line: 3, rule: "font-size", text: "font-size: 14px" },
      { line: 4, rule: "spacing", text: "padding: 12px" },
    ]);
  });

  it("skips braced and valueless directives", () => {
    expect(
      findStyleViolations(
        "a.svelte",
        '<div style:color={c} style:padding="{p}" style:color></div>',
      ),
    ).toEqual([]);
  });
});

describe("SVG presentation attributes", () => {
  it("flags colour literals in markup", () => {
    const src = [
      "<svg>",
      '  <linearGradient><stop stop-color="#fff" /></linearGradient>',
      '  <circle fill="red" stroke="rgb(0, 0, 0)" />',
      "</svg>",
    ].join("\n");
    expect(findStyleViolations("icon.svelte", src)).toEqual([
      { line: 2, rule: "colour", text: 'stop-color="#fff"' },
      { line: 3, rule: "colour", text: 'fill="red"' },
      { line: 3, rule: "colour", text: 'stroke="rgb(0, 0, 0)"' },
    ]);
  });

  it("accepts neutral values, tokens and braces", () => {
    const src =
      '<svg><path fill="none" stroke="currentColor" stop-color="transparent" ' +
      'flood-color="inherit" lighting-color="var(--sh-fg)" fill={c} /></svg>';
    expect(findStyleViolations("icon.svelte", src)).toEqual([]);
  });

  it("never scans script blocks", () => {
    const src = [
      "<script>",
      '  const icon = \'<circle fill="#fff" stroke="red" />\';',
      "</script>",
      "<div></div>",
    ].join("\n");
    expect(findStyleViolations("a.svelte", src)).toEqual([]);
  });
});
