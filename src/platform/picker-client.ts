import { TrackerError } from "@/errors";
import { MSG, isReply, type PickerMode } from "@@/picker/src/protocol";

/** The Drive file-id shape the picker accepts; the service validates ids against the same pattern. */
export { FILE_ID } from "@@/picker/src/protocol";

export interface PickedFile {
  fileId: string;
  name: string;
}

export interface PickedFolder {
  folderId: string;
  name: string;
}

export interface PickOptions {
  pickerUrl: string;
  token: string;
  developerKey: string;
  appId: string;
  open?: typeof window.open;
}

const POLL_MS = 500;
/** The Picker page must answer with `ready` within this time. */
export const READY_TIMEOUT_MS = 15000;

let inFlight = false;

/**
 * Open the Picker page and wait for the user's choice. Resolves null on cancel or when the
 * window is closed after the page was ready. Accepts messages only from the picker's origin and
 * from the popup itself; replies must echo a per-call nonce. The token goes to the picker
 * origin only and is kept in memory.
 * Rejects `PopupBlocked` when the popup is blocked and `PickerUnavailable` when the page sends
 * no `ready` in time, is closed before `ready`, or reports an error.
 */
function pickFile(
  opts: PickOptions,
  mode: PickerMode,
): Promise<PickedFile | null> {
  const open = opts.open ?? window.open.bind(window);
  const origin = new URL(opts.pickerUrl).origin;
  if (inFlight) return Promise.reject(new Error("A picker is already open"));
  const popup = open(opts.pickerUrl, "sh-picker", "popup,width=900,height=640");
  if (!popup) {
    return Promise.reject(
      new TrackerError("PopupBlocked", "Popup was blocked"),
    );
  }
  inFlight = true;
  const nonce = crypto.randomUUID();

  return new Promise((resolve, reject) => {
    let settled = false;
    let ready = false;
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      clearInterval(timer);
      clearTimeout(readyTimer);
      inFlight = false;
    };
    const finish = (value: PickedFile | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Already closed.
      }
      reject(new TrackerError("PickerUnavailable", message));
    };

    function onMessage(event: MessageEvent) {
      if (event.origin !== origin || event.source !== popup) return;
      const d: unknown = event.data;
      if (!ready) {
        if ((d as { type?: unknown } | null)?.type !== MSG.ready) return;
        ready = true;
        clearTimeout(readyTimer);
        popup?.postMessage(
          {
            type: MSG.init,
            nonce,
            token: opts.token,
            developerKey: opts.developerKey,
            appId: opts.appId,
            mode,
          },
          origin,
        );
        return;
      }
      if (!isReply(d, nonce)) return;
      if (d.type === MSG.result) finish({ fileId: d.fileId, name: d.name });
      else if (d.type === MSG.cancel) finish(null);
      else fail(d.message || "The Google Picker failed to load");
    }

    window.addEventListener("message", onMessage);
    const readyTimer = setTimeout(
      () => fail("The Google Picker did not respond"),
      READY_TIMEOUT_MS,
    );
    const timer = setInterval(() => {
      // done() posts the result and then closes the popup: let a queued result message win.
      if (popup.closed)
        setTimeout(
          () =>
            ready
              ? finish(null)
              : fail("The Google Picker was closed before it loaded"),
          0,
        );
    }, POLL_MS);
  });
}

/** Open the picker in spreadsheet mode and wait for the user's choice. */
export function pickSpreadsheet(opts: PickOptions): Promise<PickedFile | null> {
  return pickFile(opts, "spreadsheet");
}

/** Open the picker in folder mode and wait for the user's choice; null on cancel. */
export async function pickFolder(
  opts: PickOptions,
): Promise<PickedFolder | null> {
  const file = await pickFile(opts, "folder");
  return file && { folderId: file.fileId, name: file.name };
}
