/** Keeps an open page in step with the tracker file (Excel HLD §5): other programs do not tell us about their changes. */
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { isFile } from "./text";

/** Two checks fit into the 2 s in which a change must show (Excel PRD §5). */
export const CHECK_MS = 1000;

/** Asks the worker to look at the file every second, and to re-read it when the page is shown again. Does nothing for Google Sheets. Returns the stop function. */
export function watchFile(d: {
  rpc: typeof callRpc;
  snapshot: () => TrackerSnapshot | null;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  // The next check waits for this one: a slow disk is never asked twice at once.
  async function check(): Promise<void> {
    if (isFile(d.snapshot()))
      await d.rpc("tracker.check", undefined).catch(() => {});
    if (!stopped) timer = setTimeout(() => void check(), CHECK_MS);
  }
  function onVisible(): void {
    if (document.visibilityState === "visible" && isFile(d.snapshot()))
      d.rpc("tracker.refresh", undefined).catch(() => {});
  }
  timer = setTimeout(() => void check(), CHECK_MS);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
