// Our colour rules and dropdowns, brought up to date on every read (Excel HLD §5, §8).
import {
  formattingVersion,
  headerWidth,
  ruleSpecs,
  type RuleSpec,
} from "@/tracker/colors";
import { columnLetter, isOurFormula, ruleFormula } from "@/tracker/formulas";
import { parseSettings } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { upsertSetting } from "../ops/settings-ops";
import { parseDocument } from "../ops/table-ops";
import { MAX_ROW } from "../xlsx/a1";
import { FIRST_JOB } from "../xlsx/row-map";
import {
  addDropdown,
  dropdowns,
  isValidated,
  syncColorRules,
  type Dropdown,
} from "../xlsx/rules";
import { sameName } from "../xlsx/workbook";
import { SIDE_TITLES, type SideTab, type Tracker } from "./document";
import { writeSide } from "./edits";

/** Excel calls a file damaged when a formula is longer than 8,192 characters. */
const MAX_FORMULA = 8192;
/** … or when a text in it is longer than 255; ours adds two commas and doubles quotes. */
const fitsText = (label: string): boolean =>
  label.trim().length + label.split('"').length < 254;

/** The formulas of one colour rule: several when one with every label would be too long for Excel. */
function formulasFor(spec: RuleSpec, statusCol: string): string[] {
  const whole = ruleFormula(
    {
      ...spec,
      labels: spec.labels.filter(fitsText),
      ...(spec.fallback && {
        fallback: { known: spec.fallback.known.filter(fitsText) },
      }),
    },
    statusCol,
  );
  if (whole.length <= MAX_FORMULA) return [whole];
  if (spec.fallback) {
    const { fallback, ...own } = spec;
    const rest = ruleFormula({ ...spec, labels: [], fallback }, statusCol);
    return [
      ...(own.labels.length > 0 ? formulasFor(own, statusCol) : []),
      // Too many statuses even for this one: an unknown status then has no colour.
      ...(rest.length <= MAX_FORMULA ? [rest] : []),
    ];
  }
  const half = Math.ceil(spec.labels.length / 2);
  if (spec.labels.length < 2) return [];
  return [spec.labels.slice(0, half), spec.labels.slice(half)].flatMap(
    (labels) => formulasFor({ ...spec, labels }, statusCol),
  );
}

/** The rows of one of our side tabs that a dropdown lists; null when it lists something else. */
function listed(d: Dropdown, title: string): string | null {
  const m = /^(?:'([^']+)'|([^'!]+))!\$A\$(\d+):\$A(?:\$(\d+))?$/.exec(
    d.source,
  );
  return m !== null && sameName(m[1] ?? m[2] ?? "", title)
    ? `${m[3]}:${m[4] ?? ""}`
    : null;
}

/** A dropdown source over the filled part of a side tab's first column. */
function sourceOf(t: Tracker, tab: SideTab): { rows: string; formula: string } {
  let last = FIRST_JOB;
  t.doc.tables[tab].forEach((line, i) => {
    if (String(line[0] ?? "").trim() !== "") last = Math.max(last, i + 1);
  });
  const name = t.side[tab]?.name ?? SIDE_TITLES[tab];
  const written = /^[A-Za-z]+$/.test(name) ? name : `'${name}'`;
  return {
    rows: `${FIRST_JOB}:${last}`,
    formula: `${written}!$A$${FIRST_JOB}:$A$${last}`,
  };
}

/** Our dropdowns offer exactly the filled cells: Excel lists every blank cell of a longer range. */
export function syncDropdowns(t: Tracker): void {
  for (const tab of ["statuses", "categories"] as const) {
    if (!t.side[tab]) continue;
    const { rows, formula } = sourceOf(t, tab);
    for (const sheet of [t.main, t.side.statuses])
      for (const d of sheet ? dropdowns(sheet) : []) {
        const now = listed(d, SIDE_TITLES[tab]);
        if (now !== null && now !== rows) d.setSource(formula);
      }
  }
}

/** The category of a status is picked from the Categories tab. */
export function addCategoryDropdown(t: Tracker): void {
  if (t.side.statuses && t.side.categories)
    addDropdown(
      t.side.statuses,
      { r1: FIRST_JOB, c1: 2, r2: MAX_ROW, c2: 2 },
      sourceOf(t, "categories").formula,
    );
}

/** The Status dropdown belongs to single mode only; a user's own check of the column stays. */
export function syncStatusDropdown(
  t: Tracker,
  statusCol: number,
  mode: StatusMode,
): void {
  const col = statusCol + 1;
  if (mode === "single") {
    if (!isValidated(t.main, FIRST_JOB, col))
      addDropdown(
        t.main,
        { r1: FIRST_JOB, c1: col, r2: MAX_ROW, c2: col },
        sourceOf(t, "statuses").formula,
      );
    return;
  }
  for (const d of dropdowns(t.main))
    if (
      listed(d, SIDE_TITLES.statuses) !== null &&
      d.areas.some((a) => a.c1 === col)
    )
      d.setAreas(d.areas.filter((a) => a.c1 !== col || a.c2 !== col));
}

/** Colour rules, dropdowns and the Formatting version. Writes only what is not right already; needs the side tabs. */
export function format(t: Tracker): void {
  const { schema } = parseDocument(t.doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined) return;
  const { labels, categories } = schema;
  const width = headerWidth(t.doc.tables.main[0] ?? []);
  syncColorRules(
    t.book,
    t.main,
    { r1: 1, c1: 1, r2: MAX_ROW, c2: width },
    ruleSpecs(labels, categories).flatMap((spec) =>
      formulasFor(spec, columnLetter(statusCol)).map((formula) => ({
        formula,
        color: spec.color,
      })),
    ),
    isOurFormula,
  );
  syncDropdowns(t);
  const { settings } = t.doc.tables;
  const version = formattingVersion(labels, statusCol, categories, width);
  if (parseSettings(settings).formattingVersion === version) return;
  // A new or changed tracker: a dropdown the user deleted later does not come back by itself.
  if (schema.statusMode === "single")
    syncStatusDropdown(t, statusCol, "single");
  writeSide(
    t,
    "settings",
    upsertSetting(settings, "Formatting version", version),
  );
}
