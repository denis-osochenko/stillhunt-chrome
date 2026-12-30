/** excel-storage HLD §5: what is wrong with the tracker's file, in the words the page and the popup show. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type FileState =
  /** Chrome withdrew access: one click gives it back. */
  | { kind: "access"; text: string }
  /** The file can't be read or written: set-up is the way on, a later read the way back. */
  | { kind: "problem"; text: string }
  /** The profile's file was never opened on this computer. */
  | { kind: "unknown"; text: string };

/** Added while Chrome's own question is on screen. */
export const ACCESS_ADVICE =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

const pad = (n: number) => String(n).padStart(2, "0");
/** The time of a copy, as "14:05". */
export function clock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Null when the tracker is no file or its file is fine. */
export function fileState(s: TrackerSnapshot | null): FileState | null {
  if (s?.backend !== "excel-file" || s.error === undefined) return null;
  const name = `“${s.source?.name ?? ""}”`;
  switch (s.error.code) {
    case "FileAccess":
      return {
        kind: "access",
        text: `Allow access to ${name} to see the latest copy and make changes.`,
      };
    case "FileProblem":
      return {
        kind: "problem",
        text:
          `Can't use ${name}: ${s.error.message}.` +
          (s.loadedAt === null
            ? ""
            : ` Showing the copy from ${clock(s.loadedAt)}.`),
      };
    case "FileUnknown":
      return {
        kind: "unknown",
        text: `Your tracker is the Excel file ${name}. Open it on this computer.`,
      };
    default:
      return null;
  }
}

/** What the texts call the tracker's storage. */
export const placeWord = (s: TrackerSnapshot | null): "file" | "sheet" =>
  s?.backend === "excel-file" ? "file" : "sheet";
