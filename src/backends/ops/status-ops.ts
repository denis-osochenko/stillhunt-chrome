/**
 * A status that is added with a job and taken back by its Undo, as pure document ops.
 * No runtime import from table-ops, which imports this file.
 */
import { parseCategories } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { fold } from "@/tracker/keys";
import { cleanLabel, findLabel, SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { splitStatus } from "@/tracker/status";
import { parseStatuses, statusesTable } from "@/tracker/tabs";
import type { LabelDef } from "@/tracker/types";
import { isBlankTable } from "./settings-ops";
import type { TrackerDocument } from "./table-ops";

const text = (c: Cell | undefined): string => String(c ?? "").trim();

const holdsAnything = (row: Cell[]): boolean => row.some((c) => text(c) !== "");

/** `table` with the rows added after its last row that holds anything. */
export function appendStatuses(
  table: Cell[][],
  defs: readonly LabelDef[],
): Cell[][] {
  const end = table.findLastIndex(holdsAnything) + 1;
  return [
    ...table.slice(0, end),
    ...defs.map((d) => [d.label, d.category]),
    ...table.slice(end + defs.length),
  ];
}

/** The statuses the document lists; a blank Statuses tab counts as the seed list. */
export function listedStatuses(doc: TrackerDocument): readonly LabelDef[] {
  const { statuses, categories } = doc.tables;
  return isBlankTable(statuses)
    ? SEED_LABELS
    : parseStatuses(statuses, parseCategories(categories));
}

/** any-status HLD §3.1. `added` is set only when a row was added; `doc` is then a new document. */
export function withNewStatus(
  doc: TrackerDocument,
  label: string,
  newUnder: string | undefined,
): { doc: TrackerDocument; added?: LabelDef } {
  if (newUnder === undefined) return { doc };
  const name = cleanLabel(label);
  if (findLabel(name, listedStatuses(doc))) return { doc };
  const category = parseCategories(doc.tables.categories).find(
    (c) => fold(c.name) === fold(newUnder),
  );
  const added: LabelDef = { label: name, category: category?.name ?? "" };
  const { statuses } = doc.tables;
  const table = isBlankTable(statuses) ? statusesTable(SEED_LABELS) : statuses;
  return {
    doc: {
      ...doc,
      tables: { ...doc.tables, statuses: appendStatuses(table, [added]) },
    },
    added,
  };
}

/** Whether any job has the label, at any place of its chain. */
function inUse(main: Cell[][], label: string): boolean {
  const column = mapHeader(main[0] ?? []).columns.Status;
  if (column === undefined) return false;
  const wanted = fold(label);
  return main
    .slice(1)
    .some((row) =>
      splitStatus(text(row[column])).some((s) => fold(s) === wanted),
    );
}

/** any-status HLD §3.3. The same document when the status has to stay. */
export function withoutAdded(
  doc: TrackerDocument,
  added: LabelDef,
): TrackerDocument {
  const { main, statuses } = doc.tables;
  const last = statuses.findLastIndex(holdsAnything);
  const row = statuses[last];
  // Row 0 is the header.
  if (row === undefined || last === 0) return doc;
  const [label, category, ...rest] = row;
  if (
    fold(label) !== fold(added.label) ||
    fold(category) !== fold(added.category) ||
    holdsAnything(rest) ||
    inUse(main, added.label)
  )
    return doc;
  // The row stays in the table, so that a diff against the old one sees it.
  const next = [...statuses];
  next[last] = ["", "", ...rest];
  return { ...doc, tables: { ...doc.tables, statuses: next } };
}
