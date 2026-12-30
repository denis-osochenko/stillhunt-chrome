/** File dialogs and access as the pages use them: a picked handle is stored, only its id travels (excel LLD §3.3). */
import { browserFileHandles } from "@/platform/file-handles";
import {
  askAccess,
  canOpenFiles,
  pickExistingFile,
  pickNewFile,
} from "@/platform/file-picker";
import type { PickedFile } from "@/platform/picker-client";

export interface FileServices {
  /** Both dialogs exist (PRD §4.1). */
  supported(): boolean;
  /** null: the dialog was closed. Throws only for a real failure. */
  pickNew(suggestedName: string): Promise<PickedFile | null>;
  pickExisting(): Promise<PickedFile | null>;
  /** Asks Chrome; first call of a click. False when refused, or when there is no handle. */
  ask(fileId: string): Promise<boolean>;
}

export function browserFileServices(): FileServices {
  const handles = browserFileHandles();
  type Handle = Awaited<ReturnType<typeof pickNewFile>>;
  const keep = async (handle: Handle): Promise<PickedFile | null> =>
    handle && { fileId: await handles.add(handle), name: handle.name };
  return {
    supported: canOpenFiles,
    pickNew: async (name) => keep(await pickNewFile(name)),
    pickExisting: async () => keep(await pickExistingFile()),
    async ask(fileId) {
      const handle = await handles.read(fileId);
      return handle !== null && askAccess(handle);
    },
  };
}
