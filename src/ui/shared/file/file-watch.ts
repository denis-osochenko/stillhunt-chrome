// A change another program made to the tracker file, seen by looking at its
// stamp while a page is open (excel LLD §8).
import type { FileServices } from "@/platform/file-pickers";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export const WATCH_EVERY_MS = 1000;

export interface FileWatchDeps {
  probe: FileServices["probe"];
  snapshot: () => TrackerSnapshot | null;
  /** Asks the worker for a fresh load. */
  load: () => void;
  doc?: Pick<
    Document,
    "visibilityState" | "addEventListener" | "removeEventListener"
  >;
}

export function createFileWatch(deps: FileWatchDeps) {
  const doc = deps.doc ?? document;
  let timer: ReturnType<typeof setInterval> | undefined;
  let seen: TrackerSnapshot | null = null;
  /** What the file looked like for the snapshot on screen; undefined: not known yet. */
  let baseline: string | undefined;
  let busy = false;

  const tracked = (): TrackerSnapshot | null => {
    const s = deps.snapshot();
    return s?.backend === "excel-file" && s.source ? s : null;
  };

  async function look(): Promise<void> {
    const s = tracked();
    if (s === null || busy) return;
    if (s !== seen) {
      seen = s;
      baseline = !s.error && s.fileStamp ? `ok:${s.fileStamp}` : undefined;
    }
    busy = true;
    try {
      const now = await deps.probe((s.source as { id: string }).id);
      if (deps.snapshot() !== s) return;
      const changed = baseline !== undefined && now !== baseline;
      baseline = now;
      if (changed) deps.load();
    } catch {
      /* the next look tries again */
    } finally {
      busy = false;
    }
  }

  const shown = () => {
    if (doc.visibilityState !== "visible" || tracked() === null) return;
    deps.load();
    void look();
  };

  return {
    start(): void {
      if (timer !== undefined) return;
      timer = setInterval(() => void look(), WATCH_EVERY_MS);
      doc.addEventListener("visibilitychange", shown);
    },
    stop(): void {
      clearInterval(timer);
      timer = undefined;
      doc.removeEventListener("visibilitychange", shown);
    },
  };
}
