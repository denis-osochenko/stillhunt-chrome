import type { FileServices } from "./excel/services";

/** Chrome answers at once unless it shows its own question. */
const QUESTION_MS = 300;

/** Asks for access to the tracker's file; `asking` is true while Chrome shows its question. */
export function createFileAccess(files: Pick<FileServices, "ask">) {
  let asking = $state(false);
  let running: Promise<boolean> | null = null;

  async function run(fileId: string): Promise<boolean> {
    const timer = setTimeout(() => (asking = true), QUESTION_MS);
    try {
      return await files.ask(fileId);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      asking = false;
      running = null;
    }
  }

  return {
    get asking() {
      return asking;
    },
    /** First call of a click. A second click while Chrome asks waits for the same answer. */
    ask: (fileId: string): Promise<boolean> => (running ??= run(fileId)),
  };
}

export type FileAccess = ReturnType<typeof createFileAccess>;
