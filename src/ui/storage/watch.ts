import type { BackendType } from "@/backends/types";
import type { callRpc } from "@/service/contract/tracker-rpc";
import { storageOf } from "./index";

export const WATCH_MS = 1000;

export interface WatchOptions {
  rpc: typeof callRpc;
  /** The storage of the tracker on screen, read at each tick. */
  backend: () => BackendType | null;
  doc: Pick<
    Document,
    "visibilityState" | "addEventListener" | "removeEventListener"
  >;
  every?: number;
}

/**
 * Keeps an open page and a watched storage in step (excel LLD §11.1): asks the worker every second
 * whether it changed, and reads it when the page becomes visible. Returns the stop.
 */
export function watchFile(o: WatchOptions): () => void {
  const watched = (): boolean => storageOf(o.backend()).watched;
  let polling = false;
  const poll = async (): Promise<void> => {
    if (polling || !watched()) return;
    polling = true;
    try {
      await o.rpc("tracker.poll", undefined);
    } catch {
      /* the next second asks again */
    } finally {
      polling = false;
    }
  };
  const shown = (): void => {
    if (o.doc.visibilityState === "visible" && watched())
      o.rpc("tracker.load", undefined).catch(() => undefined);
  };
  const timer = setInterval(() => void poll(), o.every ?? WATCH_MS);
  o.doc.addEventListener("visibilitychange", shown);
  return () => {
    clearInterval(timer);
    o.doc.removeEventListener("visibilitychange", shown);
  };
}
