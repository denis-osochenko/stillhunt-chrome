/** Chrome's access to the Excel file of the tracker, asked for inside a click (Excel storage PRD §7.1). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { TrackerFiles } from "@/platform/tracker-file";
import { describeError } from "@/ui/shared/error-text";
import { isFileTracker } from "@/ui/shared/file-problem";

type Files = Pick<TrackerFiles, "request">;

/** Asks at once; null for a tracker that is no file. */
export function askAccess(
  files: Files,
  s: TrackerSnapshot | null,
): Promise<boolean> | null {
  if (!isFileTracker(s) || !s?.source) return null;
  return files.request(s.source.id).catch(() => false);
}

/** `JobFormDeps.access`: a refusal fails the add; a copy read without access is read again with `reread`. */
export function accessGate(
  files: Files,
  snapshot: () => TrackerSnapshot | null,
  reread: () => Promise<unknown>,
): () => Promise<string | null> | null {
  return () =>
    askAccess(files, snapshot())?.then(async (granted) => {
      if (!granted) return describeError({ code: "FileAccess" }).message;
      if (snapshot()?.error?.code === "FileAccess") await reread();
      return null;
    }) ?? null;
}
