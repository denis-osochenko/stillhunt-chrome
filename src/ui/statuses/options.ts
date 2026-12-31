/** What the status list shows for a typed text, and whether a name is allowed (any-status HLD §3.5). */
import { IN_PROGRESS } from "@/tracker/categories";
import { fold } from "@/tracker/keys";
import { cleanLabel, findLabel, SEPARATORS } from "@/tracker/labels";
import { resolveBoardColumns } from "@/tracker/settings";
import { labelCategory, toneFromColour, type Tone } from "@/tracker/tone";
import type { CategoryDef, LabelDef, TrackerSchema } from "@/tracker/types";

export const REFUSAL =
  "A status can't contain a comma or semicolon: the sheet uses them between statuses.";

/** [start, end) indexes into the label: the part that matches the typed text. */
export type Hit = readonly [start: number, end: number];

export type StatusRow =
  | {
      kind: "none";
      id: "none";
      label: "No status";
      group: "";
      tone: null;
      current: boolean;
      hit: Hit | null;
    }
  | {
      kind: "status";
      id: string;
      label: string;
      group: string;
      tone: Tone | null;
      current: boolean;
      hit: Hit | null;
    }
  | {
      kind: "add";
      id: string;
      label: string;
      category: string;
      tone: Tone | null;
    };

export interface StatusList {
  rows: StatusRow[];
  /** Index of the row to highlight first; -1 without rows. */
  start: number;
  /** The line above the "add" rows. */
  heading: string | null;
  refusal: string | null;
}

export interface StatusQuery {
  schema: Pick<TrackerSchema, "labels" | "categories" | "settings">;
  /** Statuses to list although the Statuses tab lacks them: used in the sheet, or picked in this form. */
  extras: readonly LabelDef[];
  /** "" for a job without a status. */
  current: string;
  text: string;
  /** Offer "No status". */
  none: boolean;
}

export type NameCheck =
  | { kind: "empty" }
  | { kind: "refused"; text: string }
  | { kind: "exists"; label: string; category: string }
  | { kind: "new"; label: string };

type MatchRow = Exclude<StatusRow, { kind: "add" }>;
type AddRow = Extract<StatusRow, { kind: "add" }>;

const NO_CATEGORY = "No category";

/** Letters, numbers and symbols count when texts are compared; spaces and other punctuation do not. */
const COUNTS = /[\p{L}\p{N}\p{S}#]/u;
const MARK = /\p{M}/u;

/** The characters of a text that count, without accents, each with the [start, end) it came from. */
function compact(text: string): { chars: string; spans: Hit[] } {
  let chars = "";
  const spans: Hit[] = [];
  let end = 0;
  for (const point of text) {
    const start = end;
    end += point.length;
    // A final sigma is the same letter.
    const kept = [...fold(point).normalize("NFD").replaceAll("ς", "σ")]
      .filter((c) => COUNTS.test(c))
      .join("");
    chars += kept;
    for (let i = 0; i < kept.length; i++) spans.push([start, end]);
    const last = spans.at(-1);
    if (last && MARK.test(point)) spans[spans.length - 1] = [last[0], end];
  }
  return { chars, spans };
}

/** Finds the typed text in labels: undefined where it is not, null where it has no clear place. */
function matcher(text: string): (label: string) => Hit | null | undefined {
  const typed = fold(text);
  if (typed === "") return () => null;
  const { chars } = compact(text);
  return (label) => {
    if (chars !== "") {
      const { chars: all, spans } = compact(label);
      const at = all.indexOf(chars);
      const first = spans[at];
      const last = spans[at + chars.length - 1];
      if (first && last) return [first[0], last[1]];
    }
    // Punctuation alone. It also makes sure that a status that exists is listed.
    return fold(label).includes(typed) ? null : undefined;
  };
}

/** Every status once: the tracker's, then the extras, then a current one that neither has. */
function known({ schema, extras, current }: StatusQuery): LabelDef[] {
  const all = [...schema.labels];
  for (const def of [...extras, { label: current, category: "" }])
    if (fold(def.label) !== "" && !findLabel(def.label, all)) all.push(def);
  return all;
}

const toneOf = (category: CategoryDef | undefined): Tone | null =>
  toneFromColour(category?.color ?? null);

/** The statuses that match, by category in the order of the board; those without one come last. */
function matchRows(q: StatusQuery): MatchRow[] {
  const { categories } = q.schema;
  const hitOf = matcher(q.text);
  const rows: MatchRow[] = [];
  const all = known(q);
  for (const { label } of all) {
    const hit = hitOf(label);
    if (hit === undefined) continue;
    const category = labelCategory(all, categories, label);
    rows.push({
      kind: "status",
      id: `s:${fold(label)}`,
      label,
      group: category?.name ?? NO_CATEGORY,
      tone: toneOf(category),
      current: fold(label) === fold(q.current),
      hit,
    });
  }
  const groups = new Set([...resolveBoardColumns(q.schema), NO_CATEGORY]);
  const sorted = [...groups].flatMap((group) =>
    rows.filter((r) => r.group === group),
  );
  const none = q.none ? hitOf("No status") : undefined;
  if (none === undefined) return sorted;
  const row: MatchRow = {
    kind: "none",
    id: "none",
    label: "No status",
    group: "",
    tone: null,
    current: q.current === "",
    hit: none,
  };
  return [row, ...sorted];
}

/** One "add" row per category in the order of the board, or a single one when there are none. */
function addRows({ schema }: StatusQuery, label: string): AddRow[] {
  const { categories } = schema;
  if (categories.length === 0)
    return [{ kind: "add", id: "a:", label, category: "", tone: null }];
  return resolveBoardColumns(schema).map((category) => ({
    kind: "add",
    id: `a:${fold(category)}`,
    label,
    category,
    tone: toneOf(categories.find((c) => c.name === category)),
  }));
}

/** PRD §3.2: the row highlighted for a typed text; -1 for the first one. */
function firstRow(rows: readonly StatusRow[], typed: string): number {
  const exact = rows.findLastIndex(
    (r) => r.kind !== "add" && fold(r.label) === typed, // a status goes before "No status"
  );
  if (exact >= 0) return exact;
  // "No status" is an answer to "no", not to "sta": Enter must not empty the field by surprise.
  if (rows[0]?.kind === "none" && rows[0].hit?.[0] === 0) return 0;
  const status = rows.findIndex((r) => r.kind === "status");
  if (status >= 0) return status;
  const usual = rows.findIndex(
    (r) => r.kind === "add" && fold(r.category) === fold(IN_PROGRESS),
  );
  return usual >= 0 ? usual : rows.findIndex((r) => r.kind === "add");
}

export function listStatuses(q: StatusQuery): StatusList {
  if (SEPARATORS.test(q.text))
    return { rows: [], start: -1, heading: null, refusal: REFUSAL };
  const name = cleanLabel(q.text);
  const typed = fold(name);
  const found = matchRows(q);
  const adds =
    typed === "" || findLabel(name, q.schema.labels) ? [] : addRows(q, name);

  const rows = [...found, ...adds];
  const wanted =
    typed === "" ? found.findIndex((r) => r.current) : firstRow(rows, typed);
  return {
    rows,
    start: rows.length === 0 ? -1 : Math.max(wanted, 0),
    heading:
      adds.length === 0 || q.schema.categories.length === 0
        ? null
        : `${found.length === 0 ? "Add" : "Or add"} “${name}” as a new status under`,
    refusal: null,
  };
}

export function checkName(
  schema: StatusQuery["schema"],
  text: string,
): NameCheck {
  if (SEPARATORS.test(text)) return { kind: "refused", text: REFUSAL };
  const name = cleanLabel(text);
  if (fold(name) === "") return { kind: "empty" };
  const found = findLabel(name, schema.labels);
  if (!found) return { kind: "new", label: name };
  const category = labelCategory(schema.labels, schema.categories, name);
  return {
    kind: "exists",
    label: found.label,
    category: category?.name ?? "",
  };
}
