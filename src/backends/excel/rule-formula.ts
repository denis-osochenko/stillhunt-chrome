/** Our colour rules as Excel takes them (excel LLD §4). */
import type { RuleSpec } from "@/tracker/colors";
import { MARKER, ruleFormula } from "@/tracker/formulas";

/** Excel takes 8,192 characters; we stay a little under. */
const LONG = 8000;
export const MAX_FORMULA = 8192;
const MAX_CONSTANT = 255;

/** The formula's list of the Status cell, `,a,b,`, as `ruleFormula` writes it. */
function normalised(statusCol: string): string {
  const head = `AND(${MARKER},ROW()>1,`;
  const tail = '<>",")';
  const bare = ruleFormula(
    {
      kind: "category",
      category: "",
      labels: [],
      color: "",
      fallback: { known: [] },
    },
    statusCol,
  );
  return bare.slice(head.length, -tail.length);
}

/** `text` as string constants joined by `&`, each short enough for Excel. */
function constant(text: string): string {
  const chunks = [""];
  for (const char of text) {
    const last = chunks.length - 1;
    if ((chunks[last] as string).length + char.length > MAX_CONSTANT)
      chunks.push(char);
    else chunks[last] += char;
  }
  return chunks.map((c) => `"${c.replace(/"/g, '""')}"`).join("&");
}

const listOf = (labels: readonly string[]) =>
  constant(
    `,${labels.map((l) => l.trim().toLowerCase().replace(/ +/g, " ")).join(",")},`,
  );

/**
 * The same meaning with the list written once per rule instead of once per
 * label: the cell's last item, with its commas, is looked up in the labels.
 */
function shortFormula(spec: RuleSpec, statusCol: string): string {
  const n = normalised(statusCol);
  // From the last comma but one; CHAR(1) cannot be in a cell.
  const last = `MID(${n},FIND(CHAR(1),SUBSTITUTE(${n},",",CHAR(1),MAX(1,LEN(${n})-LEN(SUBSTITUTE(${n},",",""))-1))),32767)`;
  const found = (labels: readonly string[]) =>
    `FIND(${last},${listOf(labels)})`;
  const branches: string[] = [];
  if (spec.labels.length > 0) branches.push(`ISNUMBER(${found(spec.labels)})`);
  if (spec.fallback) {
    const { known } = spec.fallback;
    branches.push(known.length === 0 ? "TRUE" : `ISERROR(${found(known)})`);
  }
  const any =
    branches.length === 0
      ? "ROW()<1"
      : branches.length === 1
        ? branches[0]
        : `OR(${branches.join(",")})`;
  // An empty cell matches nothing.
  return `AND(${MARKER},ROW()>1,${n}<>",",${any})`;
}

/** `ruleFormula`, or a short form with the same meaning when that is too long. */
export function excelRuleFormula(spec: RuleSpec, statusCol: string): string {
  const full = ruleFormula(spec, statusCol);
  return full.length <= LONG ? full : shortFormula(spec, statusCol);
}
