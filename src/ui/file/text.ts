/** What every page says about a tracker that is a file (Excel PRD §4.4, §7, §8). */
import { PRODUCT_NAME } from "@/config";
import type { TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export const isFile = (s: TrackerSnapshot | null): boolean =>
  s?.backend === "excel";

/** What the user calls the place their jobs are kept in. */
export const trackerNoun = (s: TrackerSnapshot | null): "file" | "sheet" =>
  isFile(s) ? "file" : "sheet";

const pad = (n: number): string => String(n).padStart(2, "0");

/** `14:05`, or "" when nothing was ever loaded. */
export function clock(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The reason a file can't be used, in plain words that follow a colon. */
export function fileReason(e: TrackerErrorInfo): string {
  if (e.code === "SchemaInvalid")
    return "it has no Company and Title columns any more";
  if (e.code === "Unknown") return "something went wrong while reading it";
  return e.message.replace(/\.$/, "");
}

/** What a page has to say about the tracker file, and the way out: `access` one click, `problem` set-up. */
export interface FileState {
  kind: "access" | "problem";
  text: string;
}

export function fileState(s: TrackerSnapshot | null): FileState | null {
  if (s === null || !isFile(s) || s.error === undefined) return null;
  const name = s.source?.name ?? "";
  if (s.error.code === "FileNotHere") return null; // set-up shows instead
  if (s.error.code === "FileAccess")
    return {
      kind: "access",
      text: `Allow access to “${name}” to see the latest copy and make changes.`,
    };
  const at = clock(s.loadedAt);
  return {
    kind: "problem",
    text:
      `Can't use “${name}”: ${fileReason(s.error)}.` +
      (at === "" ? "" : ` Showing the copy from ${at}.`),
  };
}

/** Added while Chrome shows its own question. */
export const EVERY_VISIT_HINT =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

/** The tracker is a file this computer has never opened (Excel PRD §7.3); null otherwise. */
export function elsewhereText(s: TrackerSnapshot | null): string | null {
  return isFile(s) && s?.error?.code === "FileNotHere"
    ? `Your tracker is the Excel file “${s.source?.name ?? ""}”. Open it on this computer.`
    : null;
}

/** Why a chosen file was turned down (Excel PRD §4.4); null when the file is not the reason. */
export function refusalText(e: unknown, name: string): string | null {
  const { code, message = "" } = (e ?? {}) as Partial<TrackerErrorInfo>;
  switch (code) {
    case "FilePassword":
      return `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`;
    case "FileUnreadable":
      return `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`;
    case "FileUnsupported":
      return `“${name}” ${message.replace(/^it /, "")}. Pick another file, or create a new tracker.`;
    case "FileProblem":
      return `Can't use “${name}”: ${message}.`;
    default:
      return null;
  }
}
