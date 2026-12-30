/** excel-storage PRD §5: an open page notices within 2 s that another program changed the tracker file. */
import type { Services } from "@/ui/shared/services";

/** The worker only looks at the file's date and size, so this can be often. */
export const POLL_MS = 1000;

/** Asks the worker to look at the file while `isFile` holds; a page that comes back into view reads it anew. Returns the stop function. */
export function watchTrackerFile(
  rpc: Services["rpc"],
  isFile: () => boolean,
): () => void {
  let running = false;
  const poll = async () => {
    if (running || !isFile()) return;
    running = true;
    try {
      await rpc("tracker.poll", undefined);
    } catch {
      /* the worker is starting or was updated; the next look tells */
    } finally {
      running = false;
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible" && isFile())
      rpc("tracker.load", undefined).catch(() => {});
  };
  const timer = setInterval(() => void poll(), POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
