/** How an Excel tracker's file stands, as the pages show it (Excel PRD §7). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type FileState =
  /** Chrome withdrew access: one click brings it back (PRD §7.1). */
  | "access"
  /** Missing, locked, damaged or not keepable (PRD §7.2). */
  | "problem"
  /** This computer has never opened the file (PRD §7.3). */
  | "notHere";

const FILE_FAILURES: ReadonlySet<string> = new Set([
  "FileAccess",
  "FileProblem",
  "NoFile",
]);

/**
 * A change the file refused leaves the pages read-only until a later read: one
 * made at once would succeed though the file still can't be saved (PRD §7.2).
 */
export const isFileFailure = (e: { code: string }): boolean =>
  FILE_FAILURES.has(e.code);

export const isExcel = (s: TrackerSnapshot | null | undefined): boolean =>
  s?.backend === "excel";

export function fileState(s: TrackerSnapshot | null): FileState | null {
  if (!isExcel(s)) return null;
  switch (s?.error?.code) {
    case "FileAccess":
      return "access";
    case "FileProblem":
      return "problem";
    case "NoFile":
      return "notHere";
    default:
      return null;
  }
}

/** What the tracker is called in a text about it. */
export const trackerNoun = (s: TrackerSnapshot | null): "file" | "sheet" =>
  isExcel(s) ? "file" : "sheet";

const pad = (n: number): string => String(n).padStart(2, "0");

/** "14:02". */
export function clockTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The problem with the time of the copy on screen. */
export function problemText(s: TrackerSnapshot): string {
  const message = s.error?.message ?? "";
  return s.loadedAt === null
    ? message
    : `${message} Showing the copy from ${clockTime(s.loadedAt)}.`;
}

/** Added to the access notice while Chrome's own question may be on screen. */
export const EVERY_VISIT_HINT =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";
