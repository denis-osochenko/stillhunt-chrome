import { fold } from "./keys";
import { validateLabel } from "./labels";
import type { Cell } from "./parse";
import { SETTING_KEYS } from "./settings";
import type { CategoryDef, LabelDef, StatusMode } from "./types";

export interface ParsedSettings {
  statusMode: StatusMode;
  formattingVersion?: string;
  defaultStatus?: string;
  freshHours?: string;
  boardColumns?: string; // board HLD §9.1
  staleDays?: string; // board HLD §9.1
  linkedinPages?: string;
}

const str = (c: Cell | undefined): string => String(c ?? "").trim();

/** A tab without any text; it is treated like a missing one. A header-only tab is not blank. */
export const isBlankTable = (t: Cell[][]): boolean =>
  t.every((r) => r.every((c) => str(c) === ""));

export function parseStatuses(
  table: Cell[][],
  categories: readonly CategoryDef[],
): LabelDef[] {
  const byName = new Map(categories.map((c) => [fold(c.name), c.name]));
  const seen = new Set<string>();
  const out: LabelDef[] = [];
  for (const row of table.slice(1)) {
    const label = str(row[0]);
    if (label === "" || validateLabel(label) !== null || seen.has(fold(label)))
      continue;
    seen.add(fold(label));
    out.push({ label, category: byName.get(fold(str(row[1]))) ?? "" });
  }
  return out;
}

export function statusesTable(labels: readonly LabelDef[]): string[][] {
  return [["Label", "Category"], ...labels.map((l) => [l.label, l.category])];
}

export function parseSettings(table: Cell[][]): ParsedSettings {
  let statusMode: StatusMode = "single";
  let formattingVersion: string | undefined;
  let defaultStatus: string | undefined;
  let freshHours: string | undefined;
  let boardColumns: string | undefined;
  let staleDays: string | undefined;
  let linkedinPages: string | undefined;
  for (const row of table) {
    const key = fold(str(row[0]));
    const val = str(row[1]);
    if (key === "status mode") {
      if (fold(val) === "history") statusMode = "history";
      else if (fold(val) === "single") statusMode = "single";
    } else if (key === "formatting version" && val !== "")
      formattingVersion = val;
    // New keys keep the raw trimmed text, even "" — the row is the signal
    // (add-page HLD §6).
    else if (key === fold(SETTING_KEYS.defaultStatus)) defaultStatus = val;
    else if (key === fold(SETTING_KEYS.freshHours)) freshHours = val;
    else if (key === fold(SETTING_KEYS.boardColumns)) boardColumns = val;
    else if (key === fold(SETTING_KEYS.staleDays)) staleDays = val;
    else if (key === fold(SETTING_KEYS.linkedinPages)) linkedinPages = val;
  }
  const out: ParsedSettings = { statusMode };
  if (formattingVersion !== undefined)
    out.formattingVersion = formattingVersion;
  if (defaultStatus !== undefined) out.defaultStatus = defaultStatus;
  if (freshHours !== undefined) out.freshHours = freshHours;
  if (boardColumns !== undefined) out.boardColumns = boardColumns;
  if (staleDays !== undefined) out.staleDays = staleDays;
  if (linkedinPages !== undefined) out.linkedinPages = linkedinPages;
  return out;
}

export function settingsTable(s: ParsedSettings): string[][] {
  const t: string[][] = [
    ["Key", "Value"],
    ["Status mode", s.statusMode === "history" ? "History" : "Single"],
  ];
  if (s.defaultStatus !== undefined)
    t.push([SETTING_KEYS.defaultStatus, s.defaultStatus]);
  if (s.freshHours !== undefined)
    t.push([SETTING_KEYS.freshHours, s.freshHours]);
  if (s.boardColumns !== undefined)
    t.push([SETTING_KEYS.boardColumns, s.boardColumns]);
  if (s.staleDays !== undefined) t.push([SETTING_KEYS.staleDays, s.staleDays]);
  if (s.linkedinPages !== undefined)
    t.push([SETTING_KEYS.linkedinPages, s.linkedinPages]);
  if (s.formattingVersion !== undefined)
    t.push(["Formatting version", s.formattingVersion]);
  return t;
}
