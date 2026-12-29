/** What an extension page may do with the tracker file: pick it, ask for access, look at its date (excel HLD §3 X1). */
import { getHandle, putHandle, type FileHandle } from "./file-handles";

export interface PickedFile {
  /** The id the handle is stored under; the connection's id. */
  fileId: string;
  /** The full file name, `.xlsx` included. */
  name: string;
}

export interface FileServices {
  /** Whether this browser lets an extension open files. */
  supported(): boolean;
  /** The system's save dialog; null when it was closed. An existing file chosen there is emptied by the browser. */
  pickNew(suggestedName: string): Promise<PickedFile | null>;
  /** The system's open dialog, `.xlsx` only; null when it was closed. */
  pickExisting(): Promise<PickedFile | null>;
  /** Stores a picked file under another id too: the id of a connection made on another computer. */
  keepAs(fileId: string, id: string): Promise<void>;
  /** Asks Chrome for access to change the file. Call it inside a click. */
  allow(fileId: string): Promise<boolean>;
  /** `<lastModified>:<size>`, `no-access` or `gone`. */
  probe(fileId: string): Promise<string>;
}

interface Pickers {
  showSaveFilePicker?: (o: object) => Promise<FileHandle>;
  showOpenFilePicker?: (o: object) => Promise<FileHandle[]>;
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

// Looked up at each call: a browser setting (or a test) can change them.
const pickers = (): Pickers => globalThis as unknown as Pickers;

/** Null when the user closed the dialog. */
async function closedIsNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if ((e as { name?: string } | null)?.name === "AbortError") return null;
    throw e;
  }
}

async function keep(h: FileHandle | null | undefined) {
  if (!h) return null;
  const fileId = crypto.randomUUID();
  await putHandle(fileId, h);
  return { fileId, name: h.name };
}

const unsupported = () =>
  Promise.reject(new Error("This browser doesn't let extensions open files."));

export const fileServices: FileServices = {
  supported: () =>
    typeof pickers().showSaveFilePicker === "function" &&
    typeof pickers().showOpenFilePicker === "function",

  async pickNew(suggestedName) {
    const pick = pickers().showSaveFilePicker?.({
      suggestedName,
      types: TYPES,
    });
    return keep(await closedIsNull(pick ?? unsupported()));
  },

  async pickExisting() {
    const pick = pickers().showOpenFilePicker?.({
      types: TYPES,
      excludeAcceptAllOption: true,
      multiple: false,
    });
    return keep((await closedIsNull(pick ?? unsupported()))?.[0]);
  },

  async keepAs(fileId, id) {
    const h = await getHandle(fileId);
    if (h !== null) await putHandle(id, h);
  },

  async allow(fileId) {
    const h = await getHandle(fileId);
    if (h === null) return false;
    // Answers at once, without a question, when access is already granted.
    return (await h.requestPermission({ mode: "readwrite" })) === "granted";
  },

  async probe(fileId) {
    const h = await getHandle(fileId).catch(() => null);
    if (h === null) return "gone";
    try {
      if ((await h.queryPermission({ mode: "readwrite" })) !== "granted")
        return "no-access";
      const f = await h.getFile();
      return `${f.lastModified}:${f.size}`;
    } catch {
      return "gone";
    }
  },
};
