/** board HLD §8.3: panel edits through `tracker.updateCells`, with conflicts kept for "use mine". */
import type { TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { PendingWrite } from "@/service/contract/snapshot";
import { fold, renamedKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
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
  /** After a failed write: reads again unless the file itself is the problem. */
  reloadAfter(e: TrackerErrorInfo): Promise<void>;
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

/** The message for a failed save nobody is waiting on. */
export function failedSaveText(company: string, error: unknown): string {
  return `A change to ${company} couldn't be saved: ${describeError(error).message}`;
}

export function createEdits(d: EditDeps) {
  // Plain bookkeeping, never read reactively.
  const conflicts = new Map<string, string>();
  /** Rows renamed on this page: the key before to the key after. */
  const renames = new Map<string, string>();
  const slot = (key: string, header: string) => `${key}\n${fold(header)}`;

  /** The key the row has now: a save made under its old name still goes to it. */
  function keyNow(key: string): string {
    let at = key;
    const passed = new Set<string>(); // refused renames can cross and form a circle
    while (d.rowOf(at) === undefined) {
      passed.add(at);
      const next = renames.get(at);
      if (next === undefined || passed.has(next)) return key;
      at = next;
    }
    return at;
  }

  async function write(
    from: string,
    header: string,
    value: string,
    expected: string | undefined,
  ): Promise<EditResult> {
    const key = keyNow(from);
    const row = d.rowOf(key);
    if (row === undefined) return { error: describeError(undefined).message };
    const was = cellText(row, header);
    const renamed = ["company", "title"].includes(fold(header));
    const next = renamed
      ? renamedKey(
          key,
          fold(header) === "company" ? value : row.company,
          fold(header) === "title" ? value : row.title,
        )
      : key;
    const before = renames.get(next);
    renames.delete(next); // no circles: the row has this name again
    if (next !== key) renames.set(key, next);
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
      await d.reload();
      return { ok: true, key: next };
    }
    d.untrack(entry);
    if (renames.get(key) === next) renames.delete(key);
    if (before !== undefined) renames.set(next, before);
    if (d.selected() === next) d.select(key);
    // The field that would show the failure is gone (panel closed or on another card): say it here (PRD §3).
    if (d.selected() !== key)
      d.toast(failedSaveText(row.company, outcome.error));
    await d.reloadAfter(outcome.error);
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
    keyNow,
    /** `expected`: the value the edit started from; the row's current value when omitted. */
    edit: (key: string, header: string, value: string, expected?: string) =>
      write(key, header, value, expected),
    /** Keeps the user's text after a conflict: sends it again against the value the sheet holds now. */
    useMine: (key: string, header: string, value: string) =>
      write(key, header, value, conflicts.get(slot(key, header))),
  };
}
