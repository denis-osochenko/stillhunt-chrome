/** What a snapshot says about its file: access, a problem, or nothing (PRD §7, excel HLD §7), and the words that differ for a file. */
import { PRODUCT_NAME } from "@/config";
import { isFileError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** ok: usable; access: Chrome needs a click; problem: a file error; notHere: never opened on this computer. */
export type FileState = "ok" | "access" | "problem" | "notHere";

const CANT_READ = "it can't be read right now";

/** PRD §4.5 and §6: the three notes about an Excel tracker, shown in set-up's Done step and in Settings. */
export const FILE_NOTES: readonly string[] = [
  'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
  `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
  "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
];

export function isFileTracker(s: TrackerSnapshot | null): boolean {
  return s !== null && s.backend === "excel-file";
}

export function fileState(s: TrackerSnapshot | null): FileState {
  if (s === null || !isFileTracker(s) || s.error === undefined) return "ok";
  switch (s.error.code) {
    case "FileAccess":
      return "access";
    case "FileNotHere":
      return "notHere";
    case "NotConfigured":
      return "ok";
    default:
      return "problem";
  }
}

/** The reason in plain words, as the notice says it after the colon. */
export function fileReason(s: TrackerSnapshot): string {
  const error = s.error;
  if (error === undefined) return CANT_READ;
  if (error.code === "SchemaInvalid")
    return "its Company and Title columns are missing";
  return isFileError(error.code) ? error.message : CANT_READ;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Local `HH:MM` of a load time; "" for null. */
export function clockOf(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** PRD §7.2: the notice for a file problem, with the last good copy's time when there is one. */
export function problemText(s: TrackerSnapshot): string {
  const at = clockOf(s.loadedAt);
  const copy = at === "" ? "" : ` Showing the copy from ${at}.`;
  return `Can't use “${s.source?.name ?? ""}”: ${fileReason(s)}.${copy}`;
}

/** PRD §7.1: the notice for withdrawn access; `asking` adds the advice for Chrome's own question. */
export function accessText(name: string, asking: boolean): string {
  const base = `Allow access to “${name}” to see the latest copy and make changes.`;
  return asking
    ? `${base} If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.`
    : base;
}

/** The word for the tracker in the page's copy: "sheet" for Google Sheets, "file" for Excel. */
export const trackerWord = (s: TrackerSnapshot | null): "sheet" | "file" =>
  isFileTracker(s) ? "file" : "sheet";
