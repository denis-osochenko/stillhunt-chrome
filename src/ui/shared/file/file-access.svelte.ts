// Asking Chrome for access to the tracker file again (excel HLD §7).
import type { FileServices } from "@/platform/file-pickers";

/** After this long without an answer Chrome is showing its own question. */
export const ASKING_AFTER_MS = 300;

export function createFileAccess(
  files: Pick<FileServices, "request" | "preload">,
  id: string,
) {
  let asking = $state(false);
  // The handle is loaded now, so that asking is the first call of the click.
  files.preload(id).catch(() => {});

  return {
    /** Chrome's question is on screen. */
    get asking() {
      return asking;
    },
    /** Call from a click, before any wait. */
    async allow(): Promise<boolean> {
      const answer = files.request(id);
      const timer = setTimeout(() => (asking = true), ASKING_AFTER_MS);
      try {
        return await answer;
      } finally {
        clearTimeout(timer);
        asking = false;
      }
    },
  };
}
