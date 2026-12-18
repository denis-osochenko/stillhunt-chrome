import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const tokens = readFileSync("src/ui/styles/tokens.css", "utf8");
const card = readFileSync("src/ui/board/Card.svelte", "utf8");
const column = readFileSync("src/ui/board/Column.svelte", "utf8");

/** The declarations of the first rule whose selector starts with `selector`. */
function rule(css: string, selector: string): string {
  const at = css.indexOf(selector);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
}

/** Pixels of a `Npx` or `var(--token)` length. */
function px(value: string): number {
  const v = value.trim();
  const token = /^var\((--[\w-]+)\)$/.exec(v)?.[1];
  if (token) {
    const def = new RegExp(`${token}:\\s*([^;]+);`).exec(tokens)?.[1];
    expect(def, token).toBeDefined();
    return px(def ?? "");
  }
  if (v === "0") return 0;
  const n = /^(-?\d+(?:\.\d+)?)px$/.exec(v)?.[1];
  expect(n, `length ${v}`).toBeDefined();
  return Number(n);
}

const decl = (block: string, name: string) =>
  new RegExp(`(?:^|[\\s;])${name}:\\s*([^;]+);`).exec(block)?.[1] ?? "";

describe("first card in a column", () => {
  it("leaves room above for the selection ring and flash halo", () => {
    const sel = rule(card, ".card.sel {");
    const ring =
      px(decl(sel, "outline").split(/\s+/)[0] ?? "") +
      px(decl(sel, "outline-offset"));
    const halo = px(
      /--sh-focus-ring:\s*0 0 0 (\S+)/.exec(tokens)?.[1] ?? "missing",
    );
    const top = px(
      decl(rule(column, ".list {"), "padding").split(/\s+/)[0] ?? "",
    );
    expect(top).toBeGreaterThanOrEqual(Math.max(ring, halo));
  });
});
