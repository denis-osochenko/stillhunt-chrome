/**
 * Excel files on the page side: Chrome's file dialogs and its permission
 * question. Both need a click by the user. The browser functions are looked up
 * at that moment, because some browsers leave them out.
 */
import { getFile, putFile } from "./file-handles";

/** The id a chosen file is stored under, and its name. */
export interface ChosenFile {
  fileId: string;
  name: string;
}

export interface FileServices {
  /** False in a browser that does not let extensions open files. */
  supported(): boolean;
  /** The system's save dialog, `name` (no extension) filled in; null when it was closed. An existing file chosen there is empty from now on. */
  save(name: string): Promise<ChosenFile | null>;
  /** The system's open dialog, `.xlsx` files only; null when it was closed. */
  open(): Promise<ChosenFile | null>;
  /**
   * Whether the file may be read and changed, asking Chrome when it may not.
   * Call it from a click, before anything slow. A file this computer does not
   * know has nothing to ask for: true, and the worker reports it.
   */
  ask(fileId: string): Promise<boolean>;
}

const TYPES = [
  {
    description: "Excel file",
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx" as const,
      ],
    },
  },
];

type Permission = { mode: "readwrite" };
type Handle = FileSystemFileHandle & {
  queryPermission(p: Permission): Promise<PermissionState>;
  requestPermission(p: Permission): Promise<PermissionState>;
};
type Pickers = {
  showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]>;
};
const pickers = () => globalThis as unknown as Pickers;

/** The user closed the dialog. */
const isAbort = (e: unknown) =>
  (e as { name?: unknown } | null)?.name === "AbortError";

async function keep(
  pick: () => Promise<FileSystemFileHandle | undefined>,
): Promise<ChosenFile | null> {
  let handle;
  try {
    handle = await pick();
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
  if (handle === undefined) return null;
  const fileId = crypto.randomUUID();
  await putFile(fileId, handle);
  return { fileId, name: handle.name };
}

export const browserFiles: FileServices = {
  supported: () =>
    typeof pickers().showSaveFilePicker === "function" &&
    typeof pickers().showOpenFilePicker === "function",
  save: (name) =>
    keep(async () =>
      pickers().showSaveFilePicker?.({
        suggestedName: `${name.trim().replace(/\.xlsx$/i, "")}.xlsx`,
        types: TYPES,
      }),
    ),
  open: () =>
    keep(
      async () =>
        (
          await pickers().showOpenFilePicker?.({
            types: TYPES,
            excludeAcceptAllOption: true,
            multiple: false,
          })
        )?.[0],
    ),
  async ask(fileId) {
    const handle = (await getFile(fileId)) as Handle | undefined;
    if (handle === undefined) return true;
    const mode = { mode: "readwrite" } as const;
    if ((await handle.queryPermission(mode)) === "granted") return true;
    try {
      return (await handle.requestPermission(mode)) === "granted";
    } catch (e) {
      // The click is too long ago for Chrome to ask: the same as a refusal, and the next click works.
      console.warn("Could not ask for file access", e);
      return false;
    }
  },
};
