/**
 * While an extension page is open, an Excel tracker is read again when another
 * program saves it and when the page becomes visible (Excel PRD §5).
 */
import type { callRpc } from "@/service/contract/tracker-rpc";

/** Well inside the 2 s a change may take to show. */
export const CHECK_MS = 1000;

/** Returns the stop function. */
export function watchTrackerFile(rpc: typeof callRpc): () => void {
  let busy = false;
  const run = (call: () => Promise<unknown>) => {
    if (busy) return;
    busy = true;
    void call()
      .catch(() => {}) // the next tick tries again
      .finally(() => (busy = false));
  };
  const timer = setInterval(() => {
    if (document.visibilityState !== "hidden")
      run(() => rpc("tracker.check", undefined));
  }, CHECK_MS);
  const onVisibility = () => {
    if (document.visibilityState === "visible")
      run(() => rpc("tracker.load", undefined));
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
