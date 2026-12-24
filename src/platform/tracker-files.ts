/** The page side of the tracker file (Excel HLD §3): Chrome's file dialogs and its permission question. Reading and writing is the worker's. */
import {
  fileHandles,
  type HandleStore,
  type StoredHandle,
} from "./file-handles";

/** A file the user chose; `fileId` names its stored handle. */
export interface ChosenFile {
  fileId: string;
  name: string;
}

export interface TrackerFiles {
  /** False in a browser that does not let extensions open files. */
  supported(): boolean;
  /** The save dialog, with `name` filled in. Null when it was closed. Choosing an existing file empties it. */
  chooseNew(name: string): Promise<ChosenFile | null>;
  /** The open dialog, .xlsx only. Null when it was closed. */
  chooseExisting(): Promise<ChosenFile | null>;
  /**
   * Asks Chrome for access to change the file; true when it is there. Needs
   * the user's click. `onAsk` runs when Chrome shows its own question.
   */
  requestAccess(fileId: string, onAsk?: () => void): Promise<boolean>;
}

type Dialog = (o: object) => Promise<StoredHandle | StoredHandle[]>;
interface Dialogs {
  showSaveFilePicker?: Dialog;
  showOpenFilePicker?: Dialog;
}

const TYPES = [
  {
    description: "Excel file",
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
  },
];

/** An answer without a question takes a few ms; after this one is on screen. */
const ASKING_MS = 300;

export function createTrackerFiles(
  handles: HandleStore<StoredHandle> = fileHandles,
): TrackerFiles {
  // Looked up at each click, never kept (Excel PRD §14.3).
  const dialogs = () => window as unknown as Dialogs;

  async function choose(
    show: () => Promise<StoredHandle | StoredHandle[]>,
  ): Promise<ChosenFile | null> {
    let answer: StoredHandle | StoredHandle[];
    try {
      answer = await show();
    } catch (e) {
      if ((e as { name?: string } | null)?.name === "AbortError") return null;
      throw e;
    }
    const handle = Array.isArray(answer) ? answer[0] : answer;
    if (handle === undefined) return null;
    const fileId = crypto.randomUUID();
    await handles.put(fileId, handle);
    return { fileId, name: handle.name };
  }

  return {
    supported: () =>
      typeof dialogs().showSaveFilePicker === "function" &&
      typeof dialogs().showOpenFilePicker === "function",
    chooseNew: (name) =>
      choose(async () => {
        const w = dialogs();
        if (!w.showSaveFilePicker) throw new Error("No save dialog");
        return w.showSaveFilePicker({
          suggestedName: `${name}.xlsx`,
          types: TYPES,
        });
      }),
    chooseExisting: () =>
      choose(async () => {
        const w = dialogs();
        if (!w.showOpenFilePicker) throw new Error("No open dialog");
        return w.showOpenFilePicker({
          types: TYPES,
          excludeAcceptAllOption: true,
          multiple: false,
        });
      }),
    async requestAccess(fileId, onAsk) {
      const handle = await handles.get(fileId);
      if (handle === undefined) return false;
      const mode = "readwrite" as const;
      if ((await handle.queryPermission({ mode })) === "granted") return true;
      const timer = onAsk && setTimeout(onAsk, ASKING_MS);
      try {
        return (await handle.requestPermission({ mode })) === "granted";
      } catch {
        return false; // no click to go with the question
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
