import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** Whether the shown tracker is a file on this computer (Excel PRD §8). */
export const isFile = (s: Pick<TrackerSnapshot, "backend"> | null): boolean =>
  s?.backend === "excel";

/** The word a text uses for the user's tracker: "file" for Excel, "sheet" for Google Sheets (Excel PRD §8.2). */
export const trackerWord = (
  s: Pick<TrackerSnapshot, "backend"> | null,
): "file" | "sheet" => (isFile(s) ? "file" : "sheet");

/** What every Excel user is told, on the Done step and in Settings (Excel PRD §4.5). */
export const FILE_NOTES: readonly string[] = [
  "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
  `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
  "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
];

export interface FileNotice {
  kind: "access" | "problem";
  text: string;
  action: "Allow" | "Set up again";
}

const pad = (n: number): string => String(n).padStart(2, "0");
/** "14:05" in local time; "" for no time. */
export function clockTime(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The notice for a file that cannot be used now (Excel PRD §7); null when it can. `asked`: Chrome is showing its own question; `refused`: it did not give access after **Allow**. */
export function fileNotice(
  s: TrackerSnapshot | null,
  asked = false,
  refused = false,
): FileNotice | null {
  if (s?.error?.code === "AccessNeeded")
    return {
      kind: "access",
      text: `Allow access to “${s.source?.name ?? ""}” to see the latest copy and make changes.${
        asked
          ? " If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again."
          : refused
            ? " Chrome didn't give access. Try again, or open the file anew with Switch tracker in Settings."
            : ""
      }`,
      action: "Allow",
    };
  if (s?.error?.code === "FileProblem") {
    const at = clockTime(s.loadedAt);
    return {
      kind: "problem",
      text: `${s.error.message}${at === "" ? "" : ` Showing the copy from ${at}.`}`,
      action: "Set up again",
    };
  }
  return null;
}
