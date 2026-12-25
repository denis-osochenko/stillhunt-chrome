/** The Excel side of set-up: the refusal copy and the requests the controller sends (PRD §4.3, §4.4). */
import { MAX_NAME_LENGTH, PRODUCT_NAME } from "@/config";
import type { StatusMode } from "@/tracker/types";
import type { PickedFile } from "../types";

/** Shown when Chrome refuses the write permission for a picked file (PRD §4.4). */
export const ACCESS_REFUSED = `${PRODUCT_NAME} needs to change this file to keep your tracker.`;

/**
 * The refusal text for a picked file the tracker cannot use (PRD §4.4); null for any other error.
 * The reason of FileUnsupported is the error's own text, without its leading "it".
 */
export function refusalText(e: unknown, file: PickedFile): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  const reason = (e as { message?: unknown } | null)?.message;
  const name = `“${file.name}”`;
  switch (code) {
    case "FileProtected":
      return `${name} has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`;
    case "FileUnreadable":
      return `${name} isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`;
    case "FileUnsupported": {
      const what = typeof reason === "string" ? reason.replace(/^it /, "") : "";
      return `${name} ${what}. Pick another file, or create a new tracker.`;
    }
    default:
      return null;
  }
}

const withDiscard = <T extends object>(p: T, discard: boolean) =>
  discard ? { ...p, discardPending: true } : p;

/** The `tracker.inspect` request for a picked Excel file. */
export const inspectRequest = (file: PickedFile) => ({
  type: "excel-file" as const,
  fileId: file.fileId,
});

/** The `tracker.create` request for a file the user saved to. */
export const createFileRequest = (
  fileId: string,
  statusMode: StatusMode,
  discard: boolean,
) => withDiscard({ type: "excel-file" as const, statusMode, fileId }, discard);

/** The `tracker.open` request for a picked Excel file. */
export const openFileRequest = (file: PickedFile, discard: boolean) =>
  withDiscard(
    {
      type: "excel-file" as const,
      fileId: file.fileId,
      name: file.name.slice(0, MAX_NAME_LENGTH),
    },
    discard,
  );
