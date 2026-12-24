/**
 * The system file dialogs (PRD §4.3, §4.4, §14.3): the only way the extension
 * picks or creates a tracker file. The pickers are looked up on `window` at the
 * moment of the click, so a browser that does not let extensions open files is
 * detected there (PRD §4.1) and a test can replace them (PRD §14.3).
 */

/** The one file kind the dialogs show: `.xlsx`. */
const XLSX_TYPE = {
  description: "Excel workbook",
  accept: {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
      ".xlsx",
    ],
  },
};

interface OpenOptions {
  types: (typeof XLSX_TYPE)[];
  excludeAcceptAllOption?: boolean;
}

interface SaveOptions extends OpenOptions {
  suggestedName: string;
}

declare global {
  interface Window {
    showOpenFilePicker?(options?: OpenOptions): Promise<FileSystemFileHandle[]>;
    showSaveFilePicker?(options?: SaveOptions): Promise<FileSystemFileHandle>;
  }
}

/** True when this browser lets the extension open files (PRD §4.1). */
export function canPickFiles(): boolean {
  return (
    typeof window.showOpenFilePicker === "function" &&
    typeof window.showSaveFilePicker === "function"
  );
}

/** The dialog's cancel: the user closed it without a choice (PRD §4.3, §4.4). */
const isCancel = (e: unknown): boolean =>
  typeof e === "object" &&
  e !== null &&
  (e as { name?: unknown }).name === "AbortError";

/**
 * The workbook the user picked (PRD §4.4); null when the dialog was closed.
 * Chrome grants read access with the pick; the right to change the file is
 * asked for later, in a click (PRD §4.4, §7.1).
 */
export async function pickWorkbook(): Promise<FileSystemFileHandle | null> {
  const pick = window.showOpenFilePicker;
  if (pick === undefined) return null;
  try {
    const handles = await pick.call(window, {
      types: [XLSX_TYPE],
      excludeAcceptAllOption: true,
    });
    return handles[0] ?? null;
  } catch (e) {
    if (isCancel(e)) return null;
    throw e;
  }
}

/**
 * The workbook the user chose to save into (PRD §4.3); null when the dialog was
 * closed. Saving there creates the tracker; saving over an existing file erases
 * it, which the form warns about.
 */
export async function saveWorkbook(
  suggestedName: string,
): Promise<FileSystemFileHandle | null> {
  const pick = window.showSaveFilePicker;
  if (pick === undefined) return null;
  try {
    return await pick.call(window, { types: [XLSX_TYPE], suggestedName });
  } catch (e) {
    if (isCancel(e)) return null;
    throw e;
  }
}
