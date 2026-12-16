// postMessage protocol between the extension and the Picker page. The only picker file the
// extension may import: no imports, no DOM access.
export const MSG = {
  ready: "sh-picker:ready",
  init: "sh-picker:init",
  result: "sh-picker:result",
  cancel: "sh-picker:cancel",
  error: "sh-picker:error",
} as const;

export type PickerMode = "spreadsheet" | "folder";

export interface InitMessage {
  type: typeof MSG.init;
  nonce: string;
  token: string;
  developerKey: string;
  appId: string;
  mode: PickerMode;
}

export type ReplyMessage =
  | { type: typeof MSG.result; nonce: string; fileId: string; name: string }
  | { type: typeof MSG.cancel; nonce: string }
  | { type: typeof MSG.error; nonce: string; message: string };

/** Google Drive file and folder ids. */
export const FILE_ID = /^[\w-]{10,200}$/;

function isRecord(d: unknown): d is Record<string, unknown> {
  return typeof d === "object" && d !== null;
}

/** True when `d` is a well-formed init message. */
export function isInit(d: unknown): d is InitMessage {
  return (
    isRecord(d) &&
    d.type === MSG.init &&
    typeof d.nonce === "string" &&
    d.nonce !== "" &&
    typeof d.token === "string" &&
    typeof d.developerKey === "string" &&
    typeof d.appId === "string" &&
    (d.mode === "spreadsheet" || d.mode === "folder")
  );
}

/** True when `d` is a well-formed reply that echoes `nonce`. */
export function isReply(d: unknown, nonce: string): d is ReplyMessage {
  if (!isRecord(d) || d.nonce !== nonce) return false;
  switch (d.type) {
    case MSG.result:
      return (
        typeof d.fileId === "string" &&
        FILE_ID.test(d.fileId) &&
        typeof d.name === "string"
      );
    case MSG.cancel:
      return true;
    case MSG.error:
      return typeof d.message === "string";
    default:
      return false;
  }
}
