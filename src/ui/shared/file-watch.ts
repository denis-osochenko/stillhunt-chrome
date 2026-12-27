/** Notices a tracker file another program changed (Excel storage HLD §2 E10): compares its time and size with the shown copy's. */
import type { TrackerFiles } from "@/platform/tracker-file";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export const WATCH_MS = 1000;

export interface FileWatchDeps {
  files: Pick<TrackerFiles, "stamp">;
  snapshot: () => TrackerSnapshot | null;
  /** Asks the worker to read the file again. */
  reload: () => Promise<unknown>;
}

/** Starts watching; returns the stop function. */
export function watchTrackerFile(d: FileWatchDeps): () => void {
  let busy = false;
  /** The last state a read was asked for, or seen without a need for one: asked once per change, never in a loop. */
  let asked: string | null = null;
  /** The tracker had an error at the last look. */
  let failing = false;

  async function look(): Promise<void> {
    const s = d.snapshot();
    if (busy || s?.backend !== "excel" || !s.source) return;
    busy = true;
    try {
      const seen = await d.files.stamp(s.source.id);
      if (seen === null) return;
      const fails = s.error !== undefined;
      const justFailed = fails && !failing;
      failing = fails;
      if (seen === asked) return;
      const first = asked === null;
      asked = seen;
      // With an error: the page's own load has just tried the first state, and after a failed save the file may still
      // be the shown one. Any other state is new, also the shown one of a file that was gone and is back.
      if (fails ? first || (justFailed && seen === s.stamp) : seen === s.stamp)
        return;
      await d.reload();
    } catch {
      /* the next look tries again */
    } finally {
      busy = false;
    }
  }

  function onVisible(): void {
    if (
      document.visibilityState === "visible" &&
      d.snapshot()?.backend === "excel"
    )
      void d.reload().catch(() => {});
  }

  const timer = setInterval(() => void look(), WATCH_MS);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
