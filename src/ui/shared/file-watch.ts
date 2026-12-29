/** Sees a change another program made to the tracker file and asks for a new copy (excel LLD §5). */
import type { FileServices } from "@/platform/file-access";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { isFile } from "./file-state";

const INTERVAL_MS = 1000;
/** How often one state of the file is asked for: a load that was already running may have read the state before it. */
const TRIES = 3;
/** How long an unchanged file that cannot be used is left alone: closing Excel frees a file without changing it. */
const PROBLEM_MS = 5000;

export interface FileWatchDeps {
  files: Pick<FileServices, "probe">;
  snapshot: () => TrackerSnapshot | null;
  /** Asks the worker for a new copy; the snapshot arrives by its own way. */
  load: () => Promise<unknown>;
  document?: Document;
  intervalMs?: number;
}

/** Starts the watch; returns the function that stops it. */
export function watchFile(d: FileWatchDeps): () => void {
  const doc = d.document ?? document;
  let asked = "";
  let tries = 0;
  let askedAt = 0;
  let busy = false;
  let stopped = false;

  /** Whether the snapshot already tells what the probe saw. */
  const known = (s: TrackerSnapshot, seen: string): boolean => {
    if (seen === "no-access") return s.error?.code === "FileAccess";
    if (seen === "gone") return s.error !== undefined;
    return s.error === undefined && s.fileStamp === seen;
  };

  async function look(): Promise<void> {
    const s = d.snapshot();
    const id = s?.source?.id;
    if (busy || s === null || id === undefined || !isFile(s)) return;
    busy = true;
    try {
      const seen = `${id} ${await d.files.probe(id)}`;
      if (seen !== asked) {
        asked = seen;
        tries = 0;
      }
      const now = d.snapshot();
      if (stopped || now === null || now.source?.id !== id) return;
      if (known(now, seen.slice(id.length + 1))) return;
      if (now.error !== undefined) {
        // Seldom, so that a broken file is not read in a loop.
        if (tries > 0 && Date.now() - askedAt < PROBLEM_MS) return;
      } else if (tries >= TRIES) return;
      tries++;
      askedAt = Date.now();
      await d.load();
    } catch {
      /* the next look tries again */
    } finally {
      busy = false;
    }
  }

  const onVisible = (): void => {
    if (doc.visibilityState !== "visible" || !isFile(d.snapshot())) return;
    d.load().catch(() => {});
  };

  const timer = setInterval(() => void look(), d.intervalMs ?? INTERVAL_MS);
  doc.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    clearInterval(timer);
    doc.removeEventListener("visibilitychange", onVisible);
  };
}
