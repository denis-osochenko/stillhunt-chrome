/** Re-checks an Excel file while the page is open, so a change made outside the extension shows (excel HLD §6). */

/** Pauses between checks; the page checks at once when it becomes visible again. */
const EVERY_MS = 1_000;

export function watchFile(deps: {
  check(): Promise<unknown>;
  active(): boolean;
  document: Document;
  every?: number;
}): () => void {
  const { check, active, document, every = EVERY_MS } = deps;
  // One check at a time: a slow one is not joined by the next tick.
  let busy = false;
  const tick = (): void => {
    if (busy || !active()) return;
    busy = true;
    void (async () => {
      try {
        await check();
      } catch {
        // The next tick tries again; the snapshot shows any real problem.
      } finally {
        busy = false;
      }
    })();
  };
  const onVisibility = (): void => {
    if (document.visibilityState === "visible") tick();
  };
  const timer = setInterval(tick, every);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
