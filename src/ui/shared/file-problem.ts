/**
 * The Excel file states the pages share (PRD §7.1, §7.2): withdrawn access and
 * any other file problem, composed from the snapshot the worker publishes.
 */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** True when the tracker is an Excel file (PRD §6, §8). */
export function isExcel(s: TrackerSnapshot | null): s is TrackerSnapshot {
  return s !== null && s.backend === "excel-file";
}

/** §7.1: Chrome withdrew access; the page asks for it back in a click. */
export interface AccessWithdrawn {
  kind: "access";
  name: string;
}

/** §7.2: one state for every problem with the file. */
export interface FileProblem {
  kind: "problem";
  name: string;
  /** The plain §7.2 reason; REASON_UNKNOWN only for an error outside the list. */
  reason: string;
  /** "14:02", the time of the last good copy; "" when there is none. */
  at: string;
}

export type ExcelFileState = AccessWithdrawn | FileProblem;

const REASON_MOVED = "it was moved, renamed or deleted";
const REASON_UNREADABLE = "it isn't a readable Excel file";
const REASON_NOWRITABLE = "it can't be changed";
/** For an error outside the §7.2 list; only unexpected bugs land here. */
const REASON_UNKNOWN = "something is wrong with it";

const FALLBACK_REASON: Record<string, string> = {
  NotFound: REASON_MOVED,
  ReadOnly: REASON_NOWRITABLE,
  SchemaInvalid: REASON_UNREADABLE,
};

const pad = (n: number): string => String(n).padStart(2, "0");

function clock(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * The §7.1/§7.2 state of an Excel tracker, or null when the file is fine.
 * The backend's own reason wins; the code map covers snapshots stored before
 * the reason field existed.
 */
export function excelFileState(
  s: TrackerSnapshot | null,
): ExcelFileState | null {
  if (!isExcel(s) || s.error === undefined) return null;
  const name = s.source?.name ?? "";
  if (s.error.code === "NoFileAccess") return { kind: "access", name };
  // Google sign-in states never appear with an Excel tracker (PRD §8.2).
  if (s.error.code === "AuthExpired") return null;
  const reason =
    s.error.reason ?? FALLBACK_REASON[s.error.code] ?? REASON_UNKNOWN;
  return { kind: "problem", name, reason, at: clock(s.loadedAt) };
}

/**
 * The snapshot as the pages see it: an Excel file with a problem is read-only
 * from the last good copy, whatever the worker's own flag says (PRD §7.1, §7.2).
 */
export function withProblemReadOnly(s: TrackerSnapshot): TrackerSnapshot;
export function withProblemReadOnly(
  s: TrackerSnapshot | null,
): TrackerSnapshot | null;
export function withProblemReadOnly(
  s: TrackerSnapshot | null,
): TrackerSnapshot | null {
  if (s === null || excelFileState(s) === null) return s;
  return { ...s, readOnly: true };
}

/** The §7.2 notice; the copy time appears only with a last good copy. */
export function fileProblemText(p: FileProblem): string {
  const time = p.at === "" ? "" : ` Showing the copy from ${p.at}.`;
  return `Can't use “${p.name}”: ${p.reason}.${time}`;
}

/** The §7.1 notice, plus the line about Chrome's own question (PRD §7.1). */
export function accessNoticeText(name: string): string {
  return `Allow access to “${name}” to see the latest copy and make changes. If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.`;
}
