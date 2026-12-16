import { fold } from "./keys";
import { validateLabel } from "./labels";
import type { Cell } from "./parse";
import type { CategoryDef, LabelDef, StatusMode } from "./types";

const str = (c: Cell | undefined): string => String(c ?? "").trim();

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

export function parseSettings(table: Cell[][]): {
  statusMode: StatusMode;
  formattingVersion?: string;
} {
  let statusMode: StatusMode = "single";
  let formattingVersion: string | undefined;
  for (const row of table) {
    const key = fold(str(row[0]));
    const val = str(row[1]);
    if (key === "status mode") {
      if (fold(val) === "history") statusMode = "history";
      else if (fold(val) === "single") statusMode = "single";
    } else if (key === "formatting version" && val !== "")
      formattingVersion = val;
  }
  return formattingVersion === undefined
    ? { statusMode }
    : { statusMode, formattingVersion };
}

export function settingsTable(s: {
  statusMode: StatusMode;
  formattingVersion?: string;
}): string[][] {
  const t = [
    ["Key", "Value"],
    ["Status mode", s.statusMode === "history" ? "History" : "Single"],
  ];
  if (s.formattingVersion !== undefined)
    t.push(["Formatting version", s.formattingVersion]);
  return t;
}
