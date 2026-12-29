/** What the pages show for a tracker that is a file (excel LLD §6). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { reasonOf } from "@/tracker/file-problem";

/** The tracker is a file on the user's computer: no links to it, and texts say "file". */
export const isFile = (s: TrackerSnapshot | null): boolean =>
  s?.backend === "excel";

export interface FileState {
  /**
   * `access`: Chrome withdrew access, one click gives it back (PRD §7.1).
   * `problem`: anything else went wrong (PRD §7.2).
   * `elsewhere`: this browser never opened the file (PRD §7.3).
   */
  kind: "ok" | "access" | "problem" | "elsewhere";
  /** The full file name. */
  name: string;
  /** Why the file cannot be used, for "Can't use “<name>”: <reason>."; "" unless `problem`. */
  reason: string;
  /** When the copy on screen was read, as "14:05"; "" when there is none. */
  at: string;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** A time of day as the notices show it; "" for none. */
export function clock(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Null for no tracker and for a Google Sheets one. */
export function fileStateOf(s: TrackerSnapshot | null): FileState | null {
  if (s === null || !isFile(s)) return null;
  const base = {
    name: s.source?.name ?? "",
    reason: "",
    at: clock(s.loadedAt),
  };
  const e = s.error;
  if (e === undefined) return { ...base, kind: "ok" };
  if (e.code === "FileAccess") return { ...base, kind: "access" };
  if (e.code === "FileElsewhere") return { ...base, kind: "elsewhere" };
  if (e.problem)
    return { ...base, kind: "problem", reason: reasonOf(e.problem) };
  // The only other error a readable file gives: its header row is gone.
  if (e.code === "SchemaInvalid")
    return { ...base, kind: "problem", reason: reasonOf({ kind: "noHeader" }) };
  return { ...base, kind: "problem", reason: "something went wrong" };
}
