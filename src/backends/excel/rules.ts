/** The colour rules and dropdowns as an .xlsx holds them: conditional formats and list validations. */
import { headerWidth, ruleSpecs, type RuleSpec } from "@/tracker/colors";
import {
  columnLetter,
  isOurFormula,
  MARKER,
  normFormula,
  ruleFormula,
} from "@/tracker/formulas";
import type { CategoryDef, LabelDef } from "@/tracker/types";
import { MAX_ROW, parseSqref } from "./refs";
import { encodeExcelText, type Worksheet } from "./sheet";
import type { Styles } from "./styles";
import {
  child,
  children,
  element,
  getAttr,
  removeChild,
  setAttr,
  textContent,
  textElement,
  type XElement,
} from "./xml";

/** Rows the list behind a dropdown reaches; Excel needs a closed range. */
const LIST_END = 1000;
/** Excel refuses a longer formula in a format rule. */
const MAX_FORMULA = 8000;

/** A string literal, split because Excel allows 255 characters in one. */
function literal(s: string): string {
  const parts: string[] = [];
  for (let i = 0; i < s.length; i += 200)
    parts.push(`"${s.slice(i, i + 200).replace(/"/g, '""')}"`);
  return parts.join("&");
}

const listOf = (labels: readonly string[]): string =>
  `,${labels.map((l) => l.trim().toLowerCase().replace(/ +/g, " ")).join(",")},`;

/**
 * The same test as `ruleFormula`, written to stay short in Excel: the latest
 * label is cut out once and looked up in a list.
 */
export function excelRuleFormula(spec: RuleSpec, statusCol: string): string {
  const last = `TRIM(RIGHT(SUBSTITUTE(${normFormula(statusCol)},",",REPT(" ",200)),300))`;
  const among = (labels: readonly string[]) =>
    `ISNUMBER(FIND(","&${last}&",",${literal(listOf(labels))}))`;
  const branches: string[] = [];
  if (spec.labels.length > 0) branches.push(among(spec.labels));
  if (spec.fallback) {
    const { known } = spec.fallback;
    const some = `${last}<>""`;
    branches.push(
      known.length === 0 ? some : `AND(${some},NOT(${among(known)}))`,
    );
  }
  const head = `AND(${MARKER},ROW()>1,`;
  if (branches.length === 0) return `${head}ROW()<1)`;
  if (branches.length === 1) return `${head}${branches[0]})`;
  return `${head}OR(${branches.join(",")}))`;
}

interface Existing {
  block: XElement;
  rule: XElement;
  formula: string;
}

const rulesOf = (sheet: Worksheet): Existing[] =>
  children(sheet.root, "conditionalFormatting").flatMap((block) =>
    children(block, "cfRule").map((rule) => {
      const formula = child(rule, "formula");
      return { block, rule, formula: formula ? textContent(formula) : "" };
    }),
  );

export interface Wanted {
  labels: readonly LabelDef[];
  categories: readonly CategoryDef[];
  statusCol: number;
  header: readonly unknown[];
  /** The last row holding a job: the rules must reach it. */
  last: number;
}

/**
 * Whether our rules in the file already paint what they should: the same tests
 * in the same order and colours, over every column and job. Google's form of a
 * test, as in a downloaded sheet, counts too.
 */
export function rulesUpToDate(
  sheet: Worksheet,
  styles: Styles,
  w: Wanted,
): boolean {
  const column = columnLetter(w.statusCol);
  const width = headerWidth(w.header);
  const specs = ruleSpecs(w.labels, w.categories);
  const ours = rulesOf(sheet)
    .filter((r) => isOurFormula(r.formula))
    .sort(
      (a, b) =>
        Number(getAttr(a.rule, "priority")) -
        Number(getAttr(b.rule, "priority")),
    );
  if (ours.length !== specs.length) return false;
  return specs.every((spec, i) => {
    const { block, rule, formula } = ours[i] as Existing;
    const forms = [excelRuleFormula(spec, column), ruleFormula(spec, column)];
    const [area] = parseSqref(getAttr(block, "sqref") ?? "");
    const dxf = getAttr(rule, "dxfId");
    return (
      forms.includes(formula) &&
      formula.length <= MAX_FORMULA &&
      dxf !== undefined &&
      styles.dxfFill(Number(dxf)) === spec.color.toUpperCase() &&
      area !== undefined &&
      area.r1 === 1 &&
      area.c1 === 0 &&
      area.c2 === width - 1 &&
      area.r2 >= w.last
    );
  });
}

/** Replaces our rules and puts them first; the user's keep their order. */
export function writeRules(sheet: Worksheet, styles: Styles, w: Wanted): void {
  const p = sheet.p;
  const existing = rulesOf(sheet);
  for (const { block, rule, formula } of existing)
    if (isOurFormula(formula)) {
      removeChild(block, rule);
      if (!child(block, "cfRule")) sheet.drop(block);
    }
  const column = columnLetter(w.statusCol);
  const specs = ruleSpecs(w.labels, w.categories);
  for (const { rule, formula } of existing)
    if (!isOurFormula(formula))
      setAttr(
        rule,
        "priority",
        String(Number(getAttr(rule, "priority") ?? 1) + specs.length),
      );
  if (specs.length > 0) {
    const last = columnLetter(headerWidth(w.header) - 1);
    const rules = specs.map((spec, i) =>
      element(
        `${p}cfRule`,
        {
          type: "expression",
          dxfId: styles.dxf(spec.color.toUpperCase()),
          priority: i + 1,
        },
        [
          textElement(
            `${p}formula`,
            encodeExcelText(excelRuleFormula(spec, column)),
          ),
        ],
      ),
    );
    sheet.insert(
      element(
        `${p}conditionalFormatting`,
        { sqref: `A1:${last}${MAX_ROW}` },
        rules,
      ),
    );
  }
  sheet.touch();
}

// ---- dropdowns ----

const validationsOf = (sheet: Worksheet): XElement[] => {
  const list = sheet.part("dataValidations");
  return list ? children(list, "dataValidation") : [];
};

/** The dropdown on one cell (row 1-based, column 0-based), or null. */
export function validationAt(
  sheet: Worksheet,
  row: number,
  col: number,
): XElement | null {
  return (
    validationsOf(sheet).find((v) =>
      parseSqref(getAttr(v, "sqref") ?? "").some(
        (a) => a.r1 <= row && row <= a.r2 && a.c1 <= col && col <= a.c2,
      ),
    ) ?? null
  );
}

/** The first row of the list of our dropdown on `source`, or null when the rule is not ours. */
export function ourListRow(rule: XElement, source: string): number | null {
  const strict = getAttr(rule, "showErrorMessage");
  if (getAttr(rule, "type") !== "list" || strict === "1" || strict === "true")
    return null;
  const formula = child(rule, "formula1");
  const m = /^'?(.+?)'?!\$A\$(\d+):\$?A(?:\$?\d+)?$/.exec(
    formula ? textContent(formula) : "",
  );
  return m && m[1]?.toLowerCase() === source.toLowerCase()
    ? Number(m[2])
    : null;
}

function saveList(sheet: Worksheet, list: XElement): void {
  const count = children(list, "dataValidation").length;
  if (count === 0) sheet.drop(list);
  else setAttr(list, "count", String(count));
  sheet.touch();
}

export function removeValidation(sheet: Worksheet, rule: XElement): void {
  const list = sheet.part("dataValidations") as XElement;
  removeChild(list, rule);
  saveList(sheet, list);
}

/** A dropdown of column A of `source` on `col` from row 2; other text is still accepted. */
export function addValidation(
  sheet: Worksheet,
  col: number,
  source: string,
): void {
  const p = sheet.p;
  const column = columnLetter(col);
  const list =
    sheet.part("dataValidations") ??
    sheet.insert(element(`${p}dataValidations`));
  list.children.push(
    element(
      `${p}dataValidation`,
      {
        type: "list",
        allowBlank: 1,
        showErrorMessage: 0,
        sqref: `${column}2:${column}${MAX_ROW}`,
      },
      [textElement(`${p}formula1`, `${source}!$A$2:$A$${LIST_END}`)],
    ),
  );
  saveList(sheet, list);
}
