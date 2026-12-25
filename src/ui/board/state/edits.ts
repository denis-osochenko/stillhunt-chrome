/** board HLD §8.3: panel edits through `tracker.updateCells`, with conflicts kept for "use mine". */
import { isFileState, type TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { PendingWrite } from "@/service/contract/snapshot";
import { fold, rowKey } from "@/tracker/keys";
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
  selected(): string | null;
  select(key: string | null): void;
  toast(text: string): void;
  /** "file" or "sheet", for the texts (Excel PRD §8.2); "sheet" when omitted. */
  word?(): Word;
}

type Word = "file" | "sheet";

/** The backends word these for a sheet; a file user reads their own (Excel PRD §8.2). */
const FILE_TEXT: Partial<Record<string, string>> = {
  FormulaCell: "This cell holds a formula in the file.",
  TypedCell: "This cell holds a number or a date in the file. Edit it there.",
};

/** What a refused or failed write says. */
export function saveErrorText(error: unknown, word: Word = "sheet"): string {
  const code = (error as { code?: string } | null)?.code ?? "";
  return (
    (word === "file" ? FILE_TEXT[code] : undefined) ??
    describeError(error).message
  );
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
export function failedSaveText(
  company: string,
  error: unknown,
  word?: Word,
): string {
  return `A change to ${company} couldn't be saved: ${saveErrorText(error, word)}`;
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
      await d.reload();
      return { ok: true, key: next };
    }
    d.untrack(entry);
    if (d.selected() === next) d.select(key);
    // The field that would show the failure is gone (panel closed or on another card): say it here (PRD §3).
    if (d.selected() !== key)
      d.toast(failedSaveText(row.company, outcome.error, d.word?.()));
    // Excel HLD §6: a read would succeed where the save failed and hide the reason.
    if (!isFileState(outcome.error)) await d.reload();
    if (outcome.error.code === "Conflict") {
      const cur = outcome.error.current ?? {};
      const theirs = Object.hasOwn(cur, header)
        ? (cur[header] ?? "")
        : (Object.values(cur)[0] ?? "");
      conflicts.set(slot(key, header), theirs);
      return { conflict: theirs };
    }
    return { error: saveErrorText(outcome.error, d.word?.()) };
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
