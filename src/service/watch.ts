/** `tracker.check`: reloads an immediate tracker whose file changed (excel LLD §8). */
import type { TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

export interface CheckDeps {
  /** Runs `fn` on the service's one promise chain. */
  serial<T>(fn: () => Promise<T>): Promise<T>;
  handle(): Promise<BackendHandle | null>;
  snapshot(): Promise<TrackerSnapshot | null>;
  loadNow(handle: BackendHandle): Promise<unknown>;
}

/** Callers share a check that is still waiting for its turn. */
export function createCheck(deps: CheckDeps): () => Promise<void> {
  let waiting: Promise<void> | undefined;
  return () =>
    (waiting ??= deps.serial(async () => {
      waiting = undefined; // started: a later call looks again
      const handle = await deps.handle();
      if (!handle?.immediate || !handle.backend.probe) return;
      const stamp = await handle.backend.probe();
      const snap = await deps.snapshot();
      if (snap?.source?.id === handle.source?.id && snap?.fileStamp === stamp)
        return;
      await deps.loadNow(handle);
    }));
}
