/** Excel HLD §5, §9: what a page shows and does about the tracker file's state: the notice, Allow, and noticing changes. */
import { getContext, setContext } from "svelte";
import type { FileServices } from "@/platform/local-file";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fileNotice, isFile } from "./tracker-words";

const POLL_MS = 1000;
/** Chrome answers at once unless it shows its own question. */
const QUESTION_MS = 300;

/**
 * One per page. `refresh` re-reads the tracker (`tracker.refresh`); it runs when
 * the file no longer looks like the shown copy, when the page becomes visible
 * again, and after Allow.
 */
export function createFileAccess(deps: {
  files: FileServices;
  snapshot: () => TrackerSnapshot | null;
  refresh: () => Promise<unknown>;
}) {
  const { files, snapshot, refresh } = deps;
  let asked = $state(false);
  let refused = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The stamp last acted on: a state that stays is read once, not every second. */
  let handled: string | undefined;
  let stopped = true;

  const id = (): string | null => {
    const s = snapshot();
    return isFile(s) ? (s?.source?.id ?? null) : null;
  };

  async function reread(): Promise<void> {
    await refresh().catch(() => {
      handled = undefined; // the worker did not answer: look again
    });
  }

  async function check(): Promise<void> {
    const file = id();
    if (file === null) return;
    // Access came back, on whatever way: the refusal is over.
    if (snapshot()?.error?.code !== "AccessNeeded") refused = false;
    const stamp = await files.stamp(file);
    if (stopped || file !== id() || stamp === handled) return;
    const before = handled;
    handled = stamp;
    const s = snapshot();
    // The file is as it was read last: an error shown now is about a save, and
    // its reason stays (Excel HLD §6), unless the file could not be looked at.
    const back = before === undefined || before.startsWith("!");
    if (stamp !== s?.fileStamp || (s.error !== undefined && back))
      await reread();
  }

  function tick(): void {
    timer = setTimeout(() => {
      check()
        .catch(() => {})
        .finally(() => {
          if (!stopped) tick();
        });
    }, POLL_MS);
  }

  function onVisibility(): void {
    if (document.visibilityState === "visible" && id() !== null) void reread();
  }

  return {
    /** Chrome is showing its own question. */
    get asked() {
      return asked;
    },
    get notice() {
      return fileNotice(snapshot(), asked, refused);
    },
    start() {
      stopped = false;
      const file = id();
      if (file !== null) void files.prepare(file).catch(() => {});
      document.addEventListener("visibilitychange", onVisibility);
      tick();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    },
    /**
     * Asks for access when it is missing; true when the file can be used. Call
     * it first in the click. True at once for a tracker that is not a file.
     */
    ensure(): Promise<boolean> {
      const file = id();
      if (file === null) return Promise.resolve(true);
      const answer = files.requestAccess(file);
      const question = setTimeout(() => (asked = true), QUESTION_MS);
      return answer.finally(() => {
        clearTimeout(question);
        asked = false;
      });
    },
    /** The Allow button. */
    async allow(): Promise<void> {
      refused = false;
      refused = !(await this.ensure());
      if (!refused) await reread();
    },
  };
}
export type FileAccess = ReturnType<typeof createFileAccess>;

const KEY = Symbol("file-access");
export const setFileAccess = (a: FileAccess): FileAccess => setContext(KEY, a);
/** The page's file access; undefined in a component shown outside the app shell. */
export const useFileAccess = (): FileAccess | undefined =>
  getContext<FileAccess | undefined>(KEY);
