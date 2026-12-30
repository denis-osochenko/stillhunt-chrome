import type { RuleSpec } from "./colors";

export const MARKER = 'N("stillhunt:v1")=0';

export function columnLetter(index0: number): string {
  let n = index0 + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export const quoted = (s: string): string => s.replace(/"/g, '""');
const collapseSpaces = (s: string): string => s.replace(/ +/g, " ");
/** `,label,` as the formulas compare it. */
export const wrapped = (label: string): string =>
  `,${collapseSpaces(label.trim().toLowerCase())},`;

/**
 * The status cell of row 1 as `,label 1,label 2,` in lower case. Runs of up to 8 commas collapse
 * to one (3 passes of ",," -> ","), so empty list items vanish.
 */
export function norm(statusCol: string): string {
  const inner = `","&SUBSTITUTE(SUBSTITUTE(LOWER(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE($${statusCol}1,CHAR(13),""),CHAR(10),","),";",","))),", ",",")," ,",",")&","`;
  return `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${inner},",,",","),",,",","),",,",",")`;
}

const lastOf = (labels: string[], n: string): string =>
  `OR(${labels.map((l) => `RIGHT(${n},${wrapped(l).length})="${quoted(wrapped(l))}"`).join(",")})`;

export function ruleFormula(spec: RuleSpec, statusCol: string): string {
  const head = `AND(${MARKER},ROW()>1,`;
  const n = norm(statusCol);
  const branches: string[] = [];
  if (spec.labels.length > 0) branches.push(lastOf(spec.labels, n));
  if (spec.fallback) {
    const some = `${n}<>","`;
    const { known } = spec.fallback;
    branches.push(
      known.length === 0 ? some : `AND(${some},NOT(${lastOf(known, n)}))`,
    );
  }
  if (branches.length === 0) return `${head}ROW()<1)`;
  if (branches.length === 1) return `${head}${branches[0]})`;
  return `${head}OR(${branches.join(",")}))`;
}

export type ArgSeparator = "," | ";";

/**
 * Google parses custom formulas in the spreadsheet locale: locales that write
 * decimals with a comma (uk_UA, de_DE, ...) separate arguments with `;`.
 */
export function argSeparator(locale: string | undefined): ArgSeparator {
  if (!locale) return ",";
  try {
    const decimal = new Intl.NumberFormat(locale.replace(/_/g, "-"))
      .formatToParts(1.5)
      .find((p) => p.type === "decimal")?.value;
    return decimal === "," ? ";" : ",";
  } catch {
    return ","; // not a BCP 47 tag
  }
}

/** Swaps `,` argument separators for `sep`, leaving string literals (with `""` escapes) intact. */
export function localizeFormula(formula: string, sep: ArgSeparator): string {
  if (sep === ",") return formula;
  let inString = false;
  let out = "";
  for (const ch of formula) {
    if (ch === '"') inString = !inString;
    out += !inString && ch === "," ? sep : ch;
  }
  return out;
}

// The prefix holds no argument separator, so localized copies match too.
export function isOurFormula(f: string): boolean {
  return (f.startsWith("=") ? f.slice(1) : f).startsWith(`AND(${MARKER}`);
}

// JS mirrors of the formula semantics. TRIM in Sheets/Excel collapses only runs of spaces
// (not tabs or NBSP); the mirror does exactly the same.
const trim = (s: string): string => s.replace(/ +/g, " ").replace(/^ | $/g, "");

function normalize(cell: string): string {
  const c = cell
    .replaceAll("\r", "")
    .replaceAll("\n", ",")
    .replaceAll(";", ",");
  const t = trim(c.toLowerCase());
  let n = `,${t.replaceAll(", ", ",").replaceAll(" ,", ",")},`;
  for (let i = 0; i < 3; i++) n = n.replaceAll(",,", ",");
  return n;
}

export function matchesLast(cell: string, labels: string[]): boolean {
  const n = normalize(cell);
  return labels.some((l) => n.endsWith(wrapped(l)));
}

export function matchesSpec(cell: string, spec: RuleSpec): boolean {
  if (spec.labels.length > 0 && matchesLast(cell, spec.labels)) return true;
  if (!spec.fallback) return false;
  return normalize(cell) !== "," && !matchesLast(cell, spec.fallback.known);
}
