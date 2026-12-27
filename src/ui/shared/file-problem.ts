/** What the pages say about an Excel tracker whose file cannot be used now (Excel storage PRD §7). */
import { isFileError, type TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** Whether the tracker is a file: "file" in texts, a plain name instead of links (PRD §8). */
export const isFileTracker = (s: TrackerSnapshot | null): boolean =>
  s?.backend === "excel";

/** PRD §7.1: added while Chrome asks its own question, and after a refusal. */
export const ALLOW_TIP =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

export interface FileProblem {
  /** `access`: one click (Allow) solves it. `problem`: Set up again is offered. */
  kind: "access" | "problem";
  text: string;
  /** The clause after "Can't use “name”:"; "" for `access`. */
  reason: string;
}

/** The reason as a clause, without a full stop. */
export function fileReason(e: TrackerErrorInfo): string {
  if (isFileError(e.code)) return e.message;
  if (e.code === "SchemaInvalid") return "it has no Company and Title columns";
  return "it couldn't be read";
}

export function clockTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Null when the tracker is not a file, works, or was never opened on this computer (set-up covers that). */
export function fileProblem(s: TrackerSnapshot | null): FileProblem | null {
  if (s === null || !isFileTracker(s) || s.error === undefined) return null;
  if (s.error.code === "FileElsewhere") return null;
  const name = s.source?.name ?? "";
  if (s.error.code === "FileAccess")
    return {
      kind: "access",
      text: `Allow access to “${name}” to see the latest copy and make changes.`,
      reason: "",
    };
  const reason = fileReason(s.error);
  const copy =
    s.loadedAt === null
      ? ""
      : ` Showing the copy from ${clockTime(s.loadedAt)}.`;
  return {
    kind: "problem",
    text: `Can't use “${name}”: ${reason}.${copy}`,
    reason,
  };
}
