/**
 * The colour rules of a tracker file (excel LLD §8.1): the same meaning as `ruleFormula`, but
 * the last label is taken once and looked up in a list. Excel refuses a formula over 8,192
 * characters and a text in it over 255, and calls the file damaged.
 */
import type { RuleSpec } from "./colors";
import { MARKER, norm, quoted, wrapped } from "./formulas";
import { hasUnseen, validateLabel } from "./labels";

/** Below Excel's 8,192, with room for what Excel adds when it writes the formula again. */
const MAX_FORMULA = 8000;
/** Characters of a label the formula looks at. */
const MAX_LABEL = 200;
const PIECE = 120;

const lastLabel = (n: string): string =>
  `TRIM(RIGHT(SUBSTITUTE(RIGHT(${n},${MAX_LABEL + 2}),",",REPT(" ",${MAX_LABEL + 2})),${2 * (MAX_LABEL + 2)}))`;

/** The text as literals of up to 120 characters: also with every quote doubled none passes 255. */
function literal(text: string): string {
  const pieces: string[] = [];
  let piece = "";
  for (const ch of text) {
    if (piece.length + ch.length > PIECE) {
      pieces.push(piece);
      piece = "";
    }
    piece += ch;
  }
  pieces.push(piece);
  return pieces.map((p) => `"${quoted(p)}"`).join("&");
}

/** Labels that can be the last one of a cell and stand in a formula: no separator or unseen character inside, not too long. */
const usable = (labels: readonly string[]): string[] =>
  labels
    .filter((l) => validateLabel(l) === null && !hasUnseen(l))
    .map((l) => wrapped(l).slice(1, -1))
    .filter((l) => l.length <= MAX_LABEL);

const oneOf = (last: string, labels: readonly string[]): string =>
  `ISNUMBER(FIND(","&${last}&",",${literal(`,${labels.join(",")},`)}))`;

/**
 * The formulas that together colour the rows of `spec`: one in most cases, more when one would
 * be too long for Excel. None when there is nothing to match.
 */
export function fileRuleFormulas(spec: RuleSpec, statusCol: string): string[] {
  const last = lastLabel(norm(statusCol));
  const rule = (test: string): string => `AND(${MARKER},ROW()>1,${test})`;
  const own = usable(spec.labels);
  const known = usable(spec.fallback?.known ?? []);
  const some = `${last}<>""`;
  const fallback =
    spec.fallback === undefined
      ? null
      : known.length === 0
        ? some
        : `AND(${some},NOT(${oneOf(last, known)}))`;
  const tests = [
    ...(own.length > 0 ? [oneOf(last, own)] : []),
    ...(fallback === null ? [] : [fallback]),
  ];
  const [first] = tests;
  if (first === undefined) return [];
  const whole = rule(tests.length === 1 ? first : `OR(${tests.join(",")})`);
  if (whole.length <= MAX_FORMULA) return [whole];

  const out: string[] = [];
  let group: string[] = [];
  for (const label of own) {
    if (
      group.length > 0 &&
      rule(oneOf(last, [...group, label])).length > MAX_FORMULA
    ) {
      out.push(rule(oneOf(last, group)));
      group = [];
    }
    group.push(label);
  }
  if (group.length > 0) out.push(rule(oneOf(last, group)));
  if (fallback !== null && rule(fallback).length <= MAX_FORMULA)
    out.push(rule(fallback));
  return out;
}
