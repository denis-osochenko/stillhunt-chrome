// What a page does with a tracker file: the system's two dialogs, the
// permission question and a look at the file's stamp (excel LLD §3.4). The
// file's content is never read or written here.
import { fileHandles, type FileHandles } from "./file-handles";

export interface PickedFile {
  id: string;
  name: string;
}

export interface FileServices {
  /** Both picker functions exist. */
  canPick(): boolean;
  /** null: the dialog was closed. */
  pickNew(suggestedName: string): Promise<PickedFile | null>;
  pickExisting(): Promise<PickedFile | null>;
  /** First call of a click. True when Chrome grants reading and writing; false on a refusal or a missing click. */
  request(id: string): Promise<boolean>;
  /** Loads the handle so that `request` needs no wait. */
  preload(id: string): Promise<void>;
  probe(id: string): Promise<"denied" | "gone" | "none" | `ok:${string}`>;
}

type Mode = { mode: "read" | "readwrite" };

/** The parts of the File System Access API that TypeScript's DOM library lacks. */
interface PermissionHandle extends FileSystemFileHandle {
  queryPermission(opts: Mode): Promise<PermissionState>;
  requestPermission(opts: Mode): Promise<PermissionState>;
}

interface Pickers {
  showSaveFilePicker?: (opts: object) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (opts: object) => Promise<FileSystemFileHandle[]>;
}

const XLSX = {
  description: "Excel file",
  accept: {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
      ".xlsx",
    ],
  },
};
const OPTIONS = { types: [XLSX], excludeAcceptAllOption: true };

export function fileServices(
  handles: FileHandles = fileHandles(),
  // Looked up at the moment of the click (PRD §14.3).
  scope: () => object = () => window,
): FileServices {
  const loaded = new Map<string, PermissionHandle>();
  const load = async (id: string): Promise<PermissionHandle | null> => {
    const handle = (await handles.get(id)) as PermissionHandle | null;
    if (handle) loaded.set(id, handle);
    else loaded.delete(id);
    return handle;
  };

  async function keep(
    pick: () => Promise<FileSystemFileHandle | undefined>,
  ): Promise<PickedFile | null> {
    let handle: FileSystemFileHandle | undefined;
    try {
      handle = await pick();
    } catch (e) {
      if ((e as { name?: string }).name === "AbortError") return null;
      throw e;
    }
    if (!handle) return null;
    const id = crypto.randomUUID();
    await handles.put(id, handle);
    loaded.set(id, handle as PermissionHandle);
    return { id, name: handle.name };
  }

  const ask = (handle: PermissionHandle): Promise<boolean> =>
    handle.requestPermission({ mode: "readwrite" }).then(
      (state) => state === "granted",
      () => false,
    );

  return {
    canPick() {
      const s = scope() as Pickers;
      return (
        typeof s.showSaveFilePicker === "function" &&
        typeof s.showOpenFilePicker === "function"
      );
    },
    pickNew: (suggestedName) =>
      keep(async () =>
        (scope() as Required<Pickers>).showSaveFilePicker({
          suggestedName,
          ...OPTIONS,
        }),
      ),
    pickExisting: () =>
      keep(async () => {
        const found = await (scope() as Required<Pickers>).showOpenFilePicker({
          ...OPTIONS,
          multiple: false,
        });
        return found[0];
      }),
    request(id) {
      const handle = loaded.get(id);
      if (handle) return ask(handle);
      return load(id).then(
        (h) => (h ? ask(h) : false),
        () => false,
      );
    },
    async preload(id) {
      await load(id);
    },
    async probe(id) {
      // Read afresh: the handle stored under an id can be replaced.
      const handle = (await handles.get(id)) as PermissionHandle | null;
      if (!handle) return "none";
      try {
        const state = await handle.queryPermission({ mode: "readwrite" });
        if (state !== "granted") return "denied";
        const file = await handle.getFile();
        return `ok:${file.lastModified}:${file.size}`;
      } catch {
        return "gone";
      }
    },
  };
}
