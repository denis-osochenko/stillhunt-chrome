/**
 * The system file dialogs and Chrome's permission to change a picked file.
 * The functions are looked up at the moment of the call, from a click
 * (Excel PRD §14.3).
 */
type Type = { description: string; accept: Record<string, string[]> };
interface PickerOptions {
  types: Type[];
  excludeAcceptAllOption: boolean;
  suggestedName?: string;
}
interface Pickers {
  showSaveFilePicker?: (o: PickerOptions) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (o: PickerOptions) => Promise<FileSystemFileHandle[]>;
}

/** The permission methods, which TypeScript's DOM types leave out. */
export interface Permissioned {
  queryPermission?: (d: { mode: "readwrite" }) => Promise<string>;
  requestPermission?: (d: { mode: "readwrite" }) => Promise<string>;
}

const XLSX: PickerOptions = {
  types: [
    {
      description: "Excel workbook",
      accept: {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
          ".xlsx",
        ],
      },
    },
  ],
  excludeAcceptAllOption: true,
};

const pickers = (): Pickers => window as unknown as Pickers;

/** False in a browser that does not let extensions open files. */
export function canPickFiles(): boolean {
  const p = pickers();
  return (
    typeof p.showSaveFilePicker === "function" &&
    typeof p.showOpenFilePicker === "function"
  );
}

/** Null when the user closed the dialog. */
async function orClosed<T>(dialog: Promise<T>): Promise<T | null> {
  try {
    return await dialog;
  } catch (e) {
    if ((e as { name?: string }).name === "AbortError") return null;
    throw e;
  }
}

/** The save dialog. An existing file chosen there is emptied by the browser. */
export async function pickNewFile(
  suggestedName: string,
): Promise<FileSystemFileHandle | null> {
  const w = pickers();
  if (!w.showSaveFilePicker) return null;
  return orClosed(w.showSaveFilePicker({ ...XLSX, suggestedName }));
}

export async function pickExistingFile(): Promise<FileSystemFileHandle | null> {
  const w = pickers();
  if (!w.showOpenFilePicker) return null;
  const picked = await orClosed(w.showOpenFilePicker(XLSX));
  return picked?.[0] ?? null;
}

const READ_WRITE = { mode: "readwrite" } as const;

/** Whether the file can be changed now; never asks. */
export async function hasFileAccess(handle: object): Promise<boolean> {
  const h = handle as Permissioned;
  if (!h.queryPermission) return true;
  return (await h.queryPermission(READ_WRITE)) === "granted";
}

/**
 * Asks Chrome for access, which it allows only during a click. False when
 * refused.
 */
export async function requestFileAccess(handle: object): Promise<boolean> {
  const h = handle as Permissioned;
  try {
    if (await hasFileAccess(handle)) return true;
    return (await h.requestPermission?.(READ_WRITE)) === "granted";
  } catch (e) {
    console.warn("Could not ask for access to the file", e);
    return false;
  }
}
