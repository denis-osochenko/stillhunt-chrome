/** The page's side of an Excel tracker (Excel storage HLD §1): system dialogs, Chrome's permission and a look at the file. */
import { stampOf } from "@/backends/types";
import {
  fileHandles,
  type FileHandle,
  type FileHandleStore,
} from "./file-handles";

export interface PickedTrackerFile {
  /** A new random ID the file is stored under. */
  fileId: string;
  /** The full file name, with `.xlsx`. */
  name: string;
  /** Set when the file is the current tracker's: pass it to `tracker.open` so the tracker keeps its ID on every computer. */
  keepId?: string;
}

export interface TrackerFiles {
  /** False in a browser that does not let extensions open files. */
  supported(): boolean;
  /** The save dialog; null when it was closed. Must run in a click. */
  pickNew(name: string): Promise<PickedTrackerFile | null>;
  /** The open dialog; null when it was closed. Must run in a click. */
  pickExisting(current?: {
    id: string;
    name: string;
  }): Promise<PickedTrackerFile | null>;
  /** Whether the file may be read and changed now; "none" when this browser has no reference to it. */
  access(fileId: string): Promise<"granted" | "blocked" | "none">;
  /** Asks Chrome for access, unless it is there already. Must run in a click; false when refused. */
  request(fileId: string): Promise<boolean>;
  /** The state of the file, `<modified>:<size>`, or `!<error name>`; null without a reference. */
  stamp(fileId: string): Promise<string | null>;
}

interface PickerOptions {
  types: { description: string; accept: Record<string, string[]> }[];
  excludeAcceptAllOption: boolean;
}

export interface PickerWindow {
  showSaveFilePicker?: (
    o: PickerOptions & { suggestedName: string },
  ) => Promise<FileHandle>;
  showOpenFilePicker?: (
    o: PickerOptions & { multiple: false },
  ) => Promise<FileHandle[]>;
}

const XLSX: PickerOptions = {
  types: [
    {
      description: "Excel file",
      accept: {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
          ".xlsx",
        ],
      },
    },
  ],
  excludeAcceptAllOption: true,
};

const nameOf = (e: unknown): string =>
  (e as { name?: string } | null)?.name ?? "Error";

/** `null` for a dialog the user closed; other errors propagate. */
async function closable<T>(open: () => Promise<T>): Promise<T | null> {
  try {
    return await open();
  } catch (e) {
    if (nameOf(e) === "AbortError") return null;
    throw e;
  }
}

export function createTrackerFiles(
  store: FileHandleStore = fileHandles,
  // Looked up at the click, never kept: the functions may be replaced after load.
  win: () => PickerWindow = () => globalThis as PickerWindow,
): TrackerFiles {
  // A handle read once is at hand for the next click, before its activation can run out.
  const known = new Map<string, FileHandle>();

  async function handleOf(fileId: string): Promise<FileHandle | null> {
    const have = known.get(fileId);
    if (have) return have;
    const handle = await store.get(fileId);
    if (handle) known.set(fileId, handle);
    return handle;
  }

  async function keep(handle: FileHandle): Promise<PickedTrackerFile> {
    const fileId = crypto.randomUUID();
    await store.put(fileId, handle);
    known.set(fileId, handle);
    return { fileId, name: handle.name };
  }

  return {
    supported: () => {
      const w = win();
      return (
        typeof w.showSaveFilePicker === "function" &&
        typeof w.showOpenFilePicker === "function"
      );
    },
    async pickNew(name) {
      const handle = await closable(() => {
        const w = win();
        if (!w.showSaveFilePicker) throw new Error("No save dialog");
        return w.showSaveFilePicker({ ...XLSX, suggestedName: name });
      });
      return handle && keep(handle);
    },
    async pickExisting(current) {
      const picked = await closable(() => {
        const w = win();
        if (!w.showOpenFilePicker) throw new Error("No open dialog");
        return w.showOpenFilePicker({ ...XLSX, multiple: false });
      });
      const handle = picked?.[0];
      if (!handle) return null;
      const file = await keep(handle);
      if (!current) return file;
      // Never opened here: the same name means the same tracker (its ID came through the profile).
      const own = await handleOf(current.id);
      const same = own
        ? await own.isSameEntry(handle).catch(() => false)
        : handle.name === current.name;
      return same ? { ...file, keepId: current.id } : file;
    },
    async access(fileId) {
      const handle = await handleOf(fileId);
      if (!handle) return "none";
      const p = await handle.queryPermission({ mode: "readwrite" });
      return p === "granted" ? "granted" : "blocked";
    },
    async request(fileId) {
      const handle = await handleOf(fileId);
      if (!handle) return false;
      const mode = { mode: "readwrite" } as const;
      if ((await handle.queryPermission(mode)) === "granted") return true;
      try {
        return (await handle.requestPermission(mode)) === "granted";
      } catch {
        return false; // the click's activation ran out: the user clicks again
      }
    },
    async stamp(fileId) {
      const handle = await handleOf(fileId);
      if (!handle) return null;
      try {
        return stampOf(await handle.getFile());
      } catch (e) {
        return `!${nameOf(e)}`;
      }
    },
  };
}
