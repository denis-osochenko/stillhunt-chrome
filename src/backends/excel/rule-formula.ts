/** The tracker's colour rule formulas, short enough for Excel, which takes at most 8,192 characters. */
import type { RuleSpec } from "@/tracker/colors";
import { MARKER, norm, wrapped } from "@/tracker/formulas";

const MAX_FORMULA = 8192;
/** Excel takes text of at most 255 characters in a formula; a quote or an emoji counts double. */
const PIECE = 120;

const literal = (s: string): string => {
  const chars = [...s];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += PIECE)
    out.push(
      `"${chars
        .slice(i, i + PIECE)
        .join("")
        .replace(/"/g, '""')}"`,
    );
  return out.join("&");
};

/** A status never holds a separator, so a label with one is never the last status. */
const usable = (labels: readonly string[]): string[] => [
  ...new Set(labels.map(wrapped).filter((l) => /^,[^,;\r\n]+,$/.test(l))),
];

/**
 * True for the cells `matchesSpec` is true for, as `ruleFormula` of a Google
 * sheet is; only a label with a comma is passed over. It takes the last
 * status out of the cell once and looks for it in one list, where the other
 * repeats the whole clean-up per label. Null when even that is too long.
 */
export function excelRuleFormula(
  spec: RuleSpec,
  statusCol: string,
): string | null {
  const n = norm(statusCol);
  const isIn = (list: string[]): string => {
    // Wider than any label: a longer status is cut and stays longer than all of them.
    const w = Math.max(...list.map((l) => l.length)) + 2;
    const last = `TRIM(RIGHT(SUBSTITUTE(RIGHT(${n},${w}),",",REPT(" ",${w})),${2 * w}))`;
    const all = literal(list.join("").replace(/,,/g, ","));
    return `ISNUMBER(FIND(","&${last}&",",${all}))`;
  };
  const own = usable(spec.labels);
  let test = own.length === 0 ? "ROW()<1" : isIn(own);
  if (spec.fallback) {
    // Its own labels and the unknown ones: any status but the labels of the other rules.
    const others = usable(spec.fallback.known).filter((l) => !own.includes(l));
    const some = `${n}<>","`;
    test = others.length === 0 ? some : `AND(${some},NOT(${isIn(others)}))`;
  }
  const formula = `AND(${MARKER},ROW()>1,${test})`;
  return formula.length > MAX_FORMULA ? null : formula;
}
