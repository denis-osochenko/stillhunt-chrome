// The colour rule formula in Excel's limits (excel LLD §4.6): the last label of
// a status is taken once instead of comparing its end with every label.
import type { RuleSpec } from "@/tracker/colors";
import {
  MARKER,
  normalizeStatus,
  statusExpression,
  wrapped,
} from "@/tracker/formulas";

export const MAX_FORMULA = 8192;
/** A literal holds at most 255 characters. */
const MAX_LITERAL = 250;
/** A longer label can't be found by the formula. */
const MAX_LABEL = 200;

const HEAD = `AND(${MARKER},ROW()>1,`;

const quote = (s: string): string => s.replace(/"/g, '""');

const usable = (labels: readonly string[]): string[] =>
  labels.filter((l) => l.length <= MAX_LABEL);

/** `",offer,accepted,"`, cut at label borders into literals joined with `&`. */
function list(labels: readonly string[]): string {
  const literals: string[] = [];
  let current = ",";
  for (const label of labels) {
    const item = quote(wrapped(label).slice(1));
    if (current.length + item.length > MAX_LITERAL) {
      literals.push(current);
      current = "";
    }
    current += item;
  }
  literals.push(current);
  return literals.map((l) => `"${l}"`).join("&");
}

const lastLabel = (column: string): string =>
  `TRIM(RIGHT(SUBSTITUTE(RIGHT(${statusExpression(column)},210),",",REPT(" ",210)),420))`;

/** The labels a rule looks for: its own, or for the fallback the other categories'. */
function wanted(spec: RuleSpec): string[] {
  if (!spec.fallback) return usable(spec.labels);
  const own = new Set(spec.labels.map(wrapped));
  return usable(spec.fallback.known.filter((l) => !own.has(wrapped(l))));
}

function formula(spec: RuleSpec, column: string, labels: string[]): string {
  const last = lastLabel(column);
  const found = `FIND(","&${last}&",",${list(labels)})`;
  return spec.fallback
    ? `${HEAD}${last}<>"",ISERROR(${found}))`
    : `${HEAD}ISNUMBER(${found}))`;
}

export function excelRuleFormula(spec: RuleSpec, column: string): string {
  const labels = wanted(spec);
  let out = formula(spec, column, labels);
  if (out.length <= MAX_FORMULA) return out;
  console.warn(`Too many labels for the colour of ${spec.category}`);
  while (out.length > MAX_FORMULA && labels.length > 0) {
    labels.pop();
    out = formula(spec, column, labels);
  }
  return out;
}

/** The mirror of the formula. */
export function matchesExcelRule(cell: string, spec: RuleSpec): boolean {
  const parts = normalizeStatus(cell).slice(-210).split(",");
  const last = (parts[parts.length - 2] ?? "")
    .replace(/ +/g, " ")
    .replace(/^ | $/g, "");
  const found = `,${wanted(spec)
    .map((l) => wrapped(l).slice(1))
    .join("")}`.includes(`,${last},`);
  return spec.fallback ? last !== "" && !found : found;
}
