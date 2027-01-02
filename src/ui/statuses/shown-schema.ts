/** The statuses a page knows: the only place that says which exist (any-status HLD §3.4). */
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { fold } from "@/tracker/keys";
import { findLabel } from "@/tracker/labels";
import { currentLabel, splitStatus } from "@/tracker/status";
import type { LabelDef, TrackerSchema } from "@/tracker/types";

type Source = Pick<TrackerSnapshot, "schema" | "rows" | "pending">;

/** The status a waiting change gives its job. */
function statusOf(p: PendingWrite): string | undefined {
  if (p.type === "setStatus") return p.label;
  if (p.type === "insertRow")
    return currentLabel(splitStatus(p.fields.status ?? ""));
  return undefined;
}

/** Whether the job of an undo keeps the status, or another job has it or waits for it (any-status HLD §3.3). */
function inUse(
  label: string,
  undo: PendingWrite & { type: "undoStatus" },
  rows: Source["rows"],
  earlier: readonly PendingWrite[],
): boolean {
  const k = fold(label);
  const has = (chain: readonly string[]) => chain.some((x) => fold(x) === k);
  return (
    has(undo.previous) ||
    rows.some((r) => r.ref.key !== undo.key && has(r.status)) ||
    earlier.some((p) => p.key !== undo.key && fold(statusOf(p)) === k)
  );
}

/** any-status HLD §3.4. The schema itself when nothing changes it. */
export function shownSchema(
  s: Source | null,
  inFlight: readonly PendingWrite[] = [],
): TrackerSchema | null {
  const schema = s?.schema ?? null;
  if (s === null || schema === null) return schema;
  const changes = [...(s.pending ?? []), ...inFlight];
  const labels = [...schema.labels];
  changes.forEach((p, i) => {
    if (p.type === "undoStatus") {
      const last = labels.at(-1);
      if (
        p.removes !== undefined &&
        last !== undefined &&
        fold(last.label) === fold(p.removes) &&
        !inUse(p.removes, p, s.rows, changes.slice(0, i))
      )
        labels.pop();
      return;
    }
    if (p.type === "updateCells" || p.newUnder === undefined) return;
    const label = statusOf(p);
    if (label === undefined || findLabel(label, labels)) return;
    const under = fold(p.newUnder);
    const category = schema.categories.find((c) => fold(c.name) === under);
    labels.push({ label, category: category?.name ?? "" });
  });
  const same =
    labels.length === schema.labels.length &&
    labels.every((l, i) => l === schema.labels[i]);
  return same ? schema : { ...schema, labels };
}

/** Statuses the sheet uses but the shown list lacks, as list extras with an empty category. */
export function unlisted(
  s: Pick<TrackerSnapshot, "unknownLabels"> | null,
  shown: TrackerSchema | null,
): LabelDef[] {
  return (s?.unknownLabels ?? [])
    .filter((label) => !findLabel(label, shown?.labels ?? []))
    .map((label) => ({ label, category: "" }));
}

/** Whether a waiting Undo may take this status out of the tracker's list before the next change is made. */
const leaving = (label: string, pending: readonly PendingWrite[]): boolean =>
  pending.some(
    (p) =>
      p.type === "undoStatus" &&
      p.removes !== undefined &&
      fold(p.removes) === fold(label),
  );

/**
 * any-status HLD §3.1: what goes with a change to `label`. `chosen`: the category of a picked "add" row.
 * `s.pending` has to hold the changes on their way to the queue too, where the host has any.
 */
export function newUnderFor(
  s: Pick<TrackerSnapshot, "schema" | "pending"> | null,
  shown: TrackerSchema | null,
  label: string,
  chosen?: string,
): string | undefined {
  if (chosen !== undefined) return chosen;
  const own = findLabel(label, s?.schema?.labels ?? []);
  if (own && !leaving(label, s?.pending ?? [])) return undefined;
  return (findLabel(label, shown?.labels ?? []) ?? own)?.category;
}
