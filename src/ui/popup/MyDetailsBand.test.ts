// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrast } from "@@/test/helpers/contrast";

// my-details PRD §5.1 and §13.1: the band is the pine bar in both themes; its colour pairs meet 4.5:1.
const tokens = readFileSync(
  path.resolve(__dirname, "../styles/tokens.css"),
  "utf8",
);

const token = (name: string): string => {
  const m = new RegExp(`--sh-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(tokens);
  if (m === null) throw new Error(`no token ${name}`);
  return m[1] ?? "";
};

/** `fg` at `alpha` over `bg`, as #rrggbb (the band's faint tints are colour-mix of paper over pine). */
function mix(fg: string, bg: string, alpha: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  const out = [1, 3, 5].map((i) =>
    Math.round(ch(fg, i) * alpha + ch(bg, i) * (1 - alpha))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${out.join("")}`;
}

describe("My details band colours", () => {
  const pine = token("bar");
  const paper = token("bar-text");
  const muted = token("bar-muted");

  it("uses the brand bar tokens, defined once so both themes share them", () => {
    expect(tokens.match(/--sh-bar:/g)).toHaveLength(1);
    expect(tokens.match(/--sh-bar-text:/g)).toHaveLength(1);
    expect(tokens.match(/--sh-bar-muted:/g)).toHaveLength(1);
  });

  it("paper text on the faint tint of a button meets 4.5:1", () => {
    const tint = mix(paper, pine, 0.08);
    expect(contrast(paper, tint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(paper, mix(paper, pine, 0.16))).toBeGreaterThanOrEqual(4.5);
  });

  it("the copied state (pine text on solid paper) meets 4.5:1", () => {
    expect(contrast(pine, paper)).toBeGreaterThanOrEqual(4.5);
  });

  it("the muted Edit and Add text on pine meets 4.5:1", () => {
    expect(contrast(muted, pine)).toBeGreaterThanOrEqual(4.5);
  });

  it("the failed state's paper border on pine meets 4.5:1", () => {
    expect(contrast(paper, pine)).toBeGreaterThanOrEqual(4.5);
  });
});
