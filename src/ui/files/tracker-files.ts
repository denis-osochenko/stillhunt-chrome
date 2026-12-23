/** The pages' side of Excel files: the pickers, the stored handles and Chrome's permission. */
import { readFileHandle, saveFileHandle } from "@/platform/file-handles";
import {
  canPickFiles,
  pickExistingFile,
  pickNewFile,
  requestFileAccess,
} from "@/platform/file-pickers";

export interface PickedTrackerFile {
  /** What the worker finds the file by. */
  id: string;
  name: string;
  /** Asks to change the file; only during a click. False when refused. */
  allow(): Promise<boolean>;
  /** Call once the file is accepted: the id the tracker is to keep for it. */
  adopt(): Promise<string>;
}

export interface TrackerFiles {
  /** False: the browser does not let extensions open files. */
  supported(): boolean;
  /** The save dialog, from a click; null when closed. */
  create(suggestedName: string): Promise<PickedTrackerFile | null>;
  /**
   * The open dialog, from a click; null when closed. `tracker` is the one the
   * profile already uses: a file of that name, on a computer that has none for
   * it, takes its id once adopted, so the computers agree.
   */
  open(tracker?: {
    id: string;
    name: string;
  }): Promise<PickedTrackerFile | null>;
  /** Asks for access to the stored file, only during a click. False when refused or unknown here. */
  allow(id: string): Promise<boolean>;
}

async function keep(
  handle: FileSystemFileHandle,
  id: string,
): Promise<PickedTrackerFile> {
  await saveFileHandle(id, handle);
  return {
    id,
    name: handle.name,
    allow: () => requestFileAccess(handle),
    adopt: async () => id,
  };
}

export const browserTrackerFiles = (): TrackerFiles => ({
  supported: canPickFiles,
  async create(suggestedName) {
    const handle = await pickNewFile(suggestedName);
    return handle && keep(handle, crypto.randomUUID());
  },
  async open(tracker) {
    const handle = await pickExistingFile();
    if (!handle) return null;
    const picked = await keep(handle, crypto.randomUUID());
    if (tracker === undefined || handle.name !== tracker.name) return picked;
    let adopted: string | undefined;
    const adopt = async () => {
      if (adopted !== undefined) return adopted;
      // A computer that has the tracker's file keeps it: this is another one.
      if ((await readFileHandle(tracker.id)) !== null) return picked.id;
      await saveFileHandle(tracker.id, handle);
      return (adopted = tracker.id);
    };
    return { ...picked, adopt };
  },
  async allow(id) {
    const handle = await readFileHandle(id);
    return handle !== null && requestFileAccess(handle);
  },
});
