/** excel-storage PRD §7.1: the Allow button of the board and Settings. */
import type { Services } from "@/ui/shared/services";

/** A question that Chrome answers by itself is over sooner than this. */
const QUESTION_MS = 250;

export function createFileAccess({
  files,
  rpc,
}: Pick<Services, "files" | "rpc">) {
  let busy = false;
  let question = $state(false);

  return {
    /** Chrome's own question is on screen. */
    get question() {
      return question;
    },
    /** Asks for the file, first thing in the click, and reads it again once allowed. */
    async allow(fileId: string): Promise<void> {
      if (busy) return;
      busy = true;
      const timer = setTimeout(() => (question = true), QUESTION_MS);
      try {
        if (await files.ask(fileId)) await rpc("tracker.load", undefined);
      } catch (e) {
        console.warn("Could not get file access", e); // the notice stays, and so does the button
      } finally {
        clearTimeout(timer);
        question = false;
        busy = false;
      }
    },
  };
}
