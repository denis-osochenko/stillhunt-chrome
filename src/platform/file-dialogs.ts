/**
 * The browser's file dialogs and its permission question. A click handler calls
 * these before any other await, or Chrome refuses (excel LLD §1, §3).
 */

const TYPES = [
  {
    description: "Excel workbook",
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
  },
];
const OPTIONS = { types: TYPES, excludeAcceptAllOption: true };

/** The calls the DOM types leave out. */
type Pickers = {
  showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]>;
};
type Permissions = {
  requestPermission(d: { mode: "readwrite" }): Promise<PermissionState>;
};

const pickers = (): Required<Pickers> =>
  globalThis as unknown as Required<Pickers>;

export function pickersAvailable(): boolean {
  const p = globalThis as unknown as Pickers;
  return (
    typeof p.showSaveFilePicker === "function" &&
    typeof p.showOpenFilePicker === "function"
  );
}

const nameOf = (e: unknown): unknown =>
  typeof e === "object" && e !== null ? (e as { name?: unknown }).name : "";

/** Null when the user closed the dialog. */
async function closable<T>(picking: Promise<T>): Promise<T | null> {
  try {
    return await picking;
  } catch (e) {
    if (nameOf(e) === "AbortError") return null;
    throw e;
  }
}

export function pickNewFile(
  suggestedName: string,
): Promise<FileSystemFileHandle | null> {
  return closable(pickers().showSaveFilePicker({ ...OPTIONS, suggestedName }));
}

export async function pickExistingFile(): Promise<FileSystemFileHandle | null> {
  const picked = await closable(pickers().showOpenFilePicker(OPTIONS));
  return picked?.[0] ?? null;
}

/** Whether the user lets us change the file; false also when Chrome will not ask. */
export async function askAccess(
  handle: FileSystemFileHandle,
): Promise<boolean> {
  try {
    const h = handle as unknown as Permissions;
    return (await h.requestPermission({ mode: "readwrite" })) === "granted";
  } catch (e) {
    if (nameOf(e) === "SecurityError") return false;
    throw e;
  }
}
