/**
 * The Excel file tracker in one place (excel PRD §5–§8): which tracker is an
 * Excel file, its name as shown, the file state the screens show, the texts
 * that go with it and the 2 s watch. Every screen asks here, never compares
 * backends itself.
 */
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fileReason } from "./error-text";
import { goToSetup } from "./app-view";

/** True for a tracker kept in an .xlsx file the user chose (excel PRD §1). */
export const isExcel = (s: TrackerSnapshot | null | undefined): boolean =>
  s?.backend === "excel";

/** The file name as the user sees it: always the full name, extension included (excel PRD §8). */
export const excelName = (s: TrackerSnapshot | null): string =>
  s?.source?.name ?? "";

/**
 * The state of an Excel file that is not usable (excel PRD §7):
 * `access` when Chrome withdrew the permission (one click allows it again);
 * `problem` with the reason for any other file problem (set-up again).
 */
export type FileState =
  { kind: "access" } | { kind: "problem"; reason: string };

/** The file state of an Excel tracker; null when it is usable or the tracker is not an Excel file. */
export function fileState(s: TrackerSnapshot | null): FileState | null {
  if (s === null || !isExcel(s)) return null;
  const code = s.error?.code;
  if (code === "FileAccess") return { kind: "access" };
  if (code !== undefined)
    return { kind: "problem", reason: fileReason(code, s.error?.message) };
  if (s.readOnly)
    return { kind: "problem", reason: fileReason("FileNotWritable") };
  return null;
}

/** "14:02" for a stored copy's time, "" without one. */
const pad = (n: number): string => String(n).padStart(2, "0");
export function clockText(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** " Showing the copy from 14:02." or "" when there is no copy time. */
export function copyNote(loadedAt: number | null): string {
  const at = clockText(loadedAt);
  return at === "" ? "" : ` Showing the copy from ${at}.`;
}

/** excel PRD §7.2: "Can't use “<name>”: <reason>. Showing the copy from 14:02." */
export const problemText = (
  name: string,
  reason: string,
  loadedAt: number | null,
): string => `Can't use “${name}”: ${reason}.${copyNote(loadedAt)}`;

/** excel PRD §7.1: the notice when Chrome withdrew access; the Chrome sentence is always added (see the report). */
export const accessText = (name: string): string =>
  `Allow access to “${name}” to see the latest copy and make changes. If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.`;

/** excel PRD §7.1: the job-sites Tracker button's hover text when the copy is shown without access. */
export const accessHover = (loadedAt: number | null): string =>
  `Showing the copy from ${clockText(loadedAt)}. Open ${PRODUCT_NAME} to update it.`;

/** excel PRD §6: the line about backup and sync, always said with an Excel tracker. */
export const BACKUP_LINE =
  "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.";

/** excel PRD §8.1 row 3: the one place the folder is named. */
export const FOLDER_HINT =
  "On your computer, in the folder where you saved it.";

/** excel PRD §4.5, §6: the three notes shown after set-up and in Settings. */
export const EXCEL_NOTES: readonly string[] = [
  "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
  `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
  "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
];

/** excel PRD §8.2 and §8.1 row 6: the popup's and the dialog's duplicate notices for an Excel tracker. */
export const POPUP_DUPLICATE_HINT_EXCEL =
  "Change the company or title to add a different role. To update this one, find it on the board.";
export const DIALOG_DUPLICATE_HINT_EXCEL =
  "Change the company or title to add a different role. To update this one, close this and open its card.";

/** excel PRD §8.2: the card's duplicate tooltip and the panel's notes for an Excel tracker. */
export const DUPLICATE_TITLE_EXCEL =
  "Two rows share this company and title. Edit one of them here or in the file.";
export const FORMULA_NOTE_EXCEL =
  "Formula in the file. Updates when the file is opened in Excel or Google Sheets.";
export const TYPED_NOTE_EXCEL = "Number or date in the file";
export const CONFLICT_NOTE_EXCEL = "Changed in the file.";

/** excel PRD §7.2: opens set-up at the storage choice (the `#setup` route). */
export function goSetUp(): void {
  goToSetup();
}

/**
 * excel PRD §5: while an Excel tracker is open on a visible extension page,
 * the file is read every 2 s, so a change made in Excel shows within 2 s.
 * Google Sheets is never read here (M14).
 */
export const WATCH_MS = 2000;

/**
 * Starts the watch; returns the stop function. `read` is called only while
 * `isExcelOpen()` holds and the page is visible, and never while a read is
 * still running. A failed read is shown by the snapshot, so it is ignored here.
 */
export function watchExcel(
  isExcelOpen: () => boolean,
  read: () => Promise<unknown>,
  every = WATCH_MS,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running || document.visibilityState !== "visible" || !isExcelOpen())
      return;
    running = true;
    read()
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  }, every);
  return () => clearInterval(timer);
}
