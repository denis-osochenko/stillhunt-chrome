/**
 * The pages' side of an Excel tracker (excel LLD §9): the file dialogs, the
 * handle held ready for the permission click, and watching the file.
 */
import type { HandleStore } from "@/backends/excel/file";
import {
  askAccess,
  pickersAvailable,
  pickExistingFile,
  pickNewFile,
} from "@/platform/file-dialogs";
import { indexedDbHandles } from "@/platform/file-handles";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export interface FileServices {
  available(): boolean;
  pickNew(suggestedName: string): Promise<FileSystemFileHandle | null>;
  pickExisting(): Promise<FileSystemFileHandle | null>;
  ask(handle: FileSystemFileHandle): Promise<boolean>;
  handles: HandleStore;
}

export const browserFileServices = (): FileServices => ({
  available: pickersAvailable,
  pickNew: pickNewFile,
  pickExisting: pickExistingFile,
  ask: askAccess,
  handles: indexedDbHandles(),
});

/**
 * Chrome asks only as the first thing a click does, so the handle is loaded
 * beforehand: on mount and whenever the tracker changes.
 */
export function createFileGrant(files: FileServices) {
  let held: { id: string; handle: FileSystemFileHandle } | null = null;
  let wanted: string | undefined;
  return {
    async preload(s: TrackerSnapshot | null): Promise<void> {
      const id = s?.backend === "excel" ? s.source?.id : undefined;
      if (id === wanted && (id === undefined || held?.id === id)) return;
      wanted = id;
      if (id === undefined) return void (held = null);
      const handle = await files.handles.get(id).catch(() => null);
      if (wanted === id) held = handle ? { id, handle } : null;
    },
    /** The click's first await. False when refused or there is no handle. */
    allow(): Promise<boolean> {
      return held ? files.ask(held.handle) : Promise.resolve(false);
    },
  };
}

const CHECK_MS = 1000;

/**
 * While the page is open, visible or not, looks for a change of the file every
 * second, one check in flight; reads it anew when the page becomes visible.
 */
export function watchFile(
  rpc: typeof callRpc,
  snapshot: () => TrackerSnapshot | null,
): () => void {
  let checking = false;
  const excel = (): boolean => snapshot()?.backend === "excel";
  const timer = setInterval(() => {
    if (!excel() || checking) return;
    checking = true;
    void rpc("tracker.check", undefined)
      ?.catch(() => {})
      .finally(() => (checking = false));
  }, CHECK_MS);
  const onVisible = (): void => {
    if (document.visibilityState === "visible" && excel())
      void rpc("tracker.load", undefined)?.catch(() => {});
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
