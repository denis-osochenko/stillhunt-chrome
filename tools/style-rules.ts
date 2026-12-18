// Finds design-system violations in UI source (CSS and Svelte style code).

export interface StyleViolation {
  line: number; // 1-based line in the original source
  rule:
    "colour" | "font-size" | "font-weight" | "spacing" | "radius" | "z-index";
  text: string; // the offending declaration, trimmed, e.g. "color: #fff"
}

type Rule = StyleViolation["rule"];

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/i;
const COLOUR_FN = /\b(?:rgba?|hsla?)\s*\(/i;
const NAMED_COLOUR =
  /\b(?:black|white|red|green|blue|gray|grey|yellow|orange|purple)\b/i;
const ZERO = /^0(?:\.0+)?$/;
const PERCENT = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%$/;
const SPACE_VAR = /^var\(\s*--sh-space-[\w-]+\s*\)$/;
const RADIUS_VAR = /^var\(\s*--sh-radius[\w-]*\s*\)$/;
const Z_INDEX_VAR = /^var\(\s*--sh-z-[\w-]+\s*\)$/;
const UNIT = /\d(?:px|rem|em|%|pt|vh|vw|vmin|vmax|ch|ex|cm|mm|in|pc|q)\b/i;
const FONT_LEN = /\d(?:px|rem|em|pt)\b|\d%/i;
const STYLE_ATTR = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const STYLE_DIRECTIVE = /style:([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const SVG_COLOUR_ATTR =
  /\b(fill|stroke|stop-color|flood-color|lighting-color)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const SPACING_PROPS = new Set([
  "padding",
  "margin",
  "gap",
  "row-gap",
  "column-gap",
  "inset",
  "top",
  "right",
  "bottom",
  "left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-block",
  "padding-inline",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-block",
  "margin-inline",
]);

const RADIUS_PROPS = new Set([
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
]);

interface Ctx {
  lineAt: (offset: number) => number;
  okLines: Set<number>;
  push: (offset: number, violation: StyleViolation) => void;
}

export function findStyleViolations(
  path: string,
  source: string,
): StyleViolation[] {
  const found: { offset: number; violation: StyleViolation }[] = [];
  const ctx: Ctx = {
    lineAt: makeLineAt(source),
    okLines: styleOkLines(source),
    push: (offset, violation) => found.push({ offset, violation }),
  };
  const clean = stripComments(source);
  if (path.endsWith(".css")) {
    scanRegion(clean, 0, ctx);
  } else if (path.endsWith(".svelte")) {
    for (const m of clean.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/g)) {
      const start = (m.index ?? 0) + m[0].indexOf(">") + 1;
      scanRegion(m[1] ?? "", start, ctx);
    }
    const markup = maskBlocks(clean); // script/style bodies are not markup
    for (const m of markup.matchAll(STYLE_ATTR)) {
      const value = m[1] ?? m[2] ?? "";
      if (value.includes("{")) continue; // dynamic binding, not static
      const start = (m.index ?? 0) + m[0].search(/["']/) + 1;
      scanRegion(value, start, ctx);
    }
    for (const m of markup.matchAll(STYLE_DIRECTIVE)) {
      const value = m[2] ?? m[3] ?? "";
      if (!m[1] || value.includes("{")) continue;
      handleDecl(`${m[1]}: ${value}`, m.index ?? 0, ctx);
    }
    for (const m of markup.matchAll(SVG_COLOUR_ATTR)) {
      const value = m[2] ?? m[3] ?? "";
      if (!m[1] || value.includes("{") || !hasColour(value)) continue;
      ctx.push(m.index ?? 0, {
        line: ctx.lineAt(m.index ?? 0),
        rule: "colour",
        text: `${m[1]}="${value}"`,
      });
    }
  }
  found.sort((a, b) => a.offset - b.offset);
  return found.map((f) => f.violation);
}

/** Replaces comment characters with spaces, keeping offsets and lines. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

/** Lines covered by a style-ok exemption comment. */
function styleOkLines(source: string): Set<number> {
  const lines = new Set<number>();
  const lineAt = makeLineAt(source);
  for (const m of source.matchAll(/\/\*[\s\S]*?\*\//g)) {
    if (!m[0].includes("style-ok")) continue;
    const from = lineAt(m.index ?? 0);
    const to = lineAt((m.index ?? 0) + m[0].length - 1);
    for (let l = from; l <= to; l++) lines.add(l);
  }
  return lines;
}

function makeLineAt(source: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < source.length; i++)
    if (source[i] === "\n") starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Index of the `}` matching the `{` at `i`, or -1. */
function matchBrace(text: string, i: number): number {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === "{") depth++;
    else if (text[j] === "}") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/**
 * Walks a CSS region: declarations end at `;`, nested `{...}` blocks are
 * recursed into, selector text before `{` is ignored. `off` is the absolute
 * offset of the region in the cleaned source.
 */
function scanRegion(css: string, off: number, ctx: Ctx): void {
  let buf = off;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === "{") {
      const close = matchBrace(css, i);
      if (close > i) {
        scanRegion(css.slice(i + 1, close), off + i + 1, ctx);
        i = close;
        buf = off + i + 1;
      }
      continue;
    }
    if (ch === ";") {
      handleDecl(css.slice(buf - off, i), buf, ctx);
      buf = off + i + 1;
    }
  }
  handleDecl(css.slice(buf - off), buf, ctx);
}

function handleDecl(text: string, absStart: number, ctx: Ctx): void {
  const lead = text.length - text.trimStart().length;
  const trimmed = text.trim();
  if (!trimmed) return;
  const startLine = ctx.lineAt(absStart + lead);
  const endLine = ctx.lineAt(absStart + lead + trimmed.length - 1);
  for (let l = startLine; l <= endLine; l++) if (ctx.okLines.has(l)) return; // style-ok exemption
  const colon = trimmed.indexOf(":");
  if (colon < 0) return;
  const prop = trimmed.slice(0, colon).trim();
  const value = trimmed.slice(colon + 1).trim();
  if (!prop || prop.startsWith("--")) return; // custom properties
  for (const rule of classify(prop, value))
    ctx.push(absStart + lead, {
      line: startLine,
      rule,
      text: trimmed.replace(/\s+/g, " "),
    });
}

function classify(prop: string, value: string): Rule[] {
  const rules: Rule[] = [];
  if (hasColour(value)) rules.push("colour");
  if (prop === "font") {
    const bare = stripVars(value); // literals outside var(...) only
    if (FONT_LEN.test(bare)) rules.push("font-size");
    if (hasBareWeight(bare)) rules.push("font-weight");
    return rules;
  }
  if (prop === "font-size") {
    if (!/^var\(\s*--sh-text-[^)]*\)$/.test(value) && value !== "inherit")
      rules.push("font-size");
    return rules;
  }
  if (prop === "font-weight") {
    if (!/^var\(\s*--sh-weight-[^)]*\)$/.test(value) && value !== "inherit")
      rules.push("font-weight");
    return rules;
  }
  if (SPACING_PROPS.has(prop) && !splitParts(value).every(okSpacingPart))
    rules.push("spacing");
  if (RADIUS_PROPS.has(prop) && !splitParts(value).every(okRadiusPart))
    rules.push("radius");
  // Stacking order lives in the z-layer tokens; no raw numbers, no local stacking.
  if (prop === "z-index" && !Z_INDEX_VAR.test(value)) rules.push("z-index");
  return rules;
}

function hasColour(value: string): boolean {
  return HEX.test(value) || COLOUR_FN.test(value) || NAMED_COLOUR.test(value);
}

/** Blanks var(...) regions (balanced) so their contents are not literals. */
function stripVars(value: string): string {
  let out = "";
  let i = 0;
  while (i < value.length) {
    if (!value.startsWith("var(", i)) {
      out += value.charAt(i);
      i++;
      continue;
    }
    let depth = 0;
    let j = i;
    for (; j < value.length; j++) {
      if (value[j] === "(") depth++;
      else if (value[j] === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    out += " ".repeat(j - i + 1);
    i = j + 1;
  }
  return out;
}

/** A bare numeric weight (100-900) or bold/bolder/lighter word. */
function hasBareWeight(bare: string): boolean {
  if (/\b(?:bold|bolder|lighter)\b/i.test(bare)) return true;
  return splitParts(bare).some((part) => /^[1-9]\d{2}$/.test(part));
}

/** Blanks the bodies of <script> and <style> blocks, keeping offsets. */
function maskBlocks(source: string): string {
  return source.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, (m) => {
    const open = m.indexOf(">") + 1;
    const close = m.lastIndexOf("<");
    return (
      m.slice(0, open) +
      m.slice(open, close).replace(/[^\n]/g, " ") +
      m.slice(close)
    );
  });
}

/** Splits a value on whitespace outside parentheses (calc keeps together). */
function splitParts(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  return parts;
}

function okSpacingPart(part: string): boolean {
  if (ZERO.test(part) || part === "auto" || PERCENT.test(part)) return true;
  if (SPACE_VAR.test(part)) return true;
  if (part.startsWith("calc(") && part.endsWith(")")) return okCalc(part);
  return false;
}

/** calc is fine when its only lengths are space tokens and plain numbers. */
function okCalc(part: string): boolean {
  const inner = part.slice("calc(".length, -1);
  const stripped = inner.replace(/var\(\s*--sh-space-[\w-]+\s*\)/g, "0");
  if (stripped.includes("var(")) return false;
  return !UNIT.test(stripped);
}

function okRadiusPart(part: string): boolean {
  return ZERO.test(part) || part === "50%" || RADIUS_VAR.test(part);
}
