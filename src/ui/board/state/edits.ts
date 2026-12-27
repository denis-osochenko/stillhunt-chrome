/** board HLD §8.3: panel edits through `tracker.updateCells`, with conflicts kept for "use mine". */
import { isFileError, type TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { PendingWrite } from "@/service/contract/snapshot";
import { fold, rowKey } from "@/tracker/keys";
import type { RowRef, TrackerRow } from "@/tracker/types";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { cellText } from "./cells";

export type EditResult =
  { ok: true; key?: string } | { conflict: string } | { error: string };

/** The in-flight entry of a write: removed on failure, marked settled on success (controller). */
export interface Tracked {
  write: PendingWrite;
  settled: boolean;
}

/** What the edit path needs from the controller. */
export interface EditDeps {
  rpc: Services["rpc"];
  /** The row with every waiting write applied; refs and `expected` come from it. */
  rowOf(key: string): TrackerRow | undefined;
  nextId(): string;
  track(write: PendingWrite): Tracked;
  untrack(e: Tracked): void;
  reload(): Promise<void>;
  selected(): string | null;
  select(key: string | null): void;
  toast(text: string): void;
}

/** An RPC that may throw is read as a failed outcome. */
export async function send(
  call: () => Promise<WriteOutcome>,
): Promise<WriteOutcome> {
  try {
    return await call();
  } catch (error) {
    return { status: "failed", error: error as TrackerErrorInfo };
  }
}

/** The reference in the answer to a saved change: a job that shares its name has a new key after it (Excel storage HLD §2 E12). */
export function landedRef(ref: unknown): RowRef | undefined {
  const r = ref as Partial<RowRef> | null | undefined;
  return typeof r?.key === "string" && typeof r.rowNumber === "number"
    ? { key: r.key, rowNumber: r.rowNumber }
    : undefined;
}

/** The message for a failed save nobody is waiting on. */
export function failedSaveText(company: string, error: unknown): string {
  return `A change to ${company} couldn't be saved: ${describeError(error).message}`;
}

export function createEdits(d: EditDeps) {
  // Plain bookkeeping, never read reactively.
  const conflicts = new Map<string, string>();
  const slot = (key: string, header: string) => `${key}\n${fold(header)}`;

  async function write(
    key: string,
    header: string,
    value: string,
    expected: string | undefined,
  ): Promise<EditResult> {
    const row = d.rowOf(key);
    if (row === undefined) return { error: describeError(undefined).message };
    const was = cellText(row, header);
    const renamed = ["company", "title"].includes(fold(header));
    const next = renamed
      ? rowKey(
          fold(header) === "company" ? value : row.company,
          fold(header) === "title" ? value : row.title,
        )
      : key;
    const entry = d.track({
      id: d.nextId(),
      type: "updateCells",
      key,
      changes: { [header]: value },
      attempts: 0,
    });
    if (d.selected() === key) d.select(next);
    const outcome = await send(() =>
      d.rpc("tracker.updateCells", {
        ref: row.ref,
        changes: { [header]: value },
        expected: { [header]: expected ?? was },
      }),
    );
    if (outcome.status !== "failed") {
      entry.settled = true;
      conflicts.delete(slot(key, header));
      const landed =
        (outcome.status === "done"
          ? landedRef(outcome.result)?.key
          : undefined) ?? next;
      await d.reload();
      if (d.selected() === next && d.rowOf(next) === undefined)
        d.select(landed);
      return { ok: true, key: landed };
    }
    d.untrack(entry);
    if (d.selected() === next) d.select(key);
    // The field that would show the failure is gone (panel closed or on another card): say it here (PRD §3).
    if (d.selected() !== key)
      d.toast(failedSaveText(row.company, outcome.error));
    if (!isFileError(outcome.error.code)) await d.reload();
    if (outcome.error.code === "Conflict") {
      const cur = outcome.error.current ?? {};
      const theirs = Object.hasOwn(cur, header)
        ? (cur[header] ?? "")
        : (Object.values(cur)[0] ?? "");
      conflicts.set(slot(key, header), theirs);
      return { conflict: theirs };
    }
    return { error: describeError(outcome.error).message };
  }

  return {
    /** `expected`: the value the edit started from; the row's current value when omitted. */
    edit: (key: string, header: string, value: string, expected?: string) =>
      write(key, header, value, expected),
    /** Keeps the user's text after a conflict: sends it again against the value the sheet holds now. */
    useMine: (key: string, header: string, value: string) =>
      write(key, header, value, conflicts.get(slot(key, header))),
  };
}
