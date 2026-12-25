/** The only code that touches the file dialogs and `requestPermission` (excel HLD §7); components get it as `services.files`. */
import type { FileHandle } from "@/backends/excel-file/file";
import type { HandleStore } from "@/platform/file-handles";

export interface PickedFile {
  fileId: string;
  name: string;
}

export interface FileServices {
  /** Both pickers exist in this browser. */
  available(): boolean;
  /** Asks where to save `<name>.xlsx`; null when the dialog was closed. */
  pickSave(name: string): Promise<PickedFile | null>;
  /** Asks for an existing Excel file; null when the dialog was closed. */
  pickOpen(): Promise<PickedFile | null>;
  /** Asks for write access; call it in a click. False: refused or the handle is not here. */
  request(fileId: string, onQuestion?: () => void): Promise<boolean>;
  /** Puts the handle kept under `from` under `to` as well; `from` stays for the worker's retain. Nothing when `from` holds none. */
  adopt(from: string, to: string): Promise<void>;
}

/** The File System Access pickers; typed here because the DOM lib may not declare them. */
export interface PickerWindow {
  showSaveFilePicker?(
    options: PickerTypes & { suggestedName: string },
  ): Promise<FileHandle>;
  showOpenFilePicker?(
    options: PickerTypes & { multiple: false; excludeAcceptAllOption: true },
  ): Promise<FileHandle[]>;
}

interface PickerTypes {
  types: {
    description: string;
    accept: Record<string, string[]>;
  }[];
}

const TYPES: PickerTypes["types"] = [
  {
    description: "Excel file",
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
  },
];

/** How long a permission request may stand before the page says Chrome is asking (the notice adds advice). */
const QUESTION_AFTER_MS = 300;

function nameOf(e: unknown): string {
  const name = (e as { name?: unknown } | null | undefined)?.name;
  return typeof name === "string" ? name : "";
}

/** Keeps the picked handle under a new id and returns the id with the file's name. */
async function keep(
  handles: HandleStore,
  picked: FileHandle,
): Promise<PickedFile> {
  const fileId = crypto.randomUUID();
  await handles.put(fileId, picked);
  return { fileId, name: picked.name };
}

export function browserFileServices(
  handles: HandleStore,
  win: PickerWindow = globalThis as PickerWindow,
): FileServices {
  return {
    available: () =>
      win.showSaveFilePicker !== undefined &&
      win.showOpenFilePicker !== undefined,

    async pickSave(name) {
      // The picker is looked up now, before any await: it must open inside the click.
      const pick = win.showSaveFilePicker;
      if (pick === undefined) throw new Error("No save picker in this browser");
      let picked: FileHandle;
      try {
        picked = await pick.call(win, {
          suggestedName: `${name}.xlsx`,
          types: TYPES,
        });
      } catch (e) {
        if (nameOf(e) === "AbortError") return null;
        throw e;
      }
      return keep(handles, picked);
    },

    async pickOpen() {
      const pick = win.showOpenFilePicker;
      if (pick === undefined) throw new Error("No open picker in this browser");
      let picked: FileHandle[];
      try {
        picked = await pick.call(win, {
          types: TYPES,
          multiple: false,
          excludeAcceptAllOption: true,
        });
      } catch (e) {
        if (nameOf(e) === "AbortError") return null;
        throw e;
      }
      const [first] = picked;
      return first === undefined ? null : keep(handles, first);
    },

    async adopt(from, to) {
      const handle = await handles.get(from);
      if (handle !== null) await handles.put(to, handle);
    },

    async request(fileId, onQuestion) {
      const handle = await handles.get(fileId);
      if (handle === null) return false;
      try {
        if (
          (await handle.queryPermission?.({ mode: "readwrite" })) === "granted"
        )
          return true;
        if (!handle.requestPermission) return false;
        const timer =
          onQuestion === undefined
            ? undefined
            : setTimeout(onQuestion, QUESTION_AFTER_MS);
        try {
          return (
            (await handle.requestPermission({ mode: "readwrite" })) ===
            "granted"
          );
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        // Chrome refuses the request outside a click or when the user says no.
        if (nameOf(e) === "SecurityError" || nameOf(e) === "NotAllowedError")
          return false;
        throw e;
      }
    },
  };
}
