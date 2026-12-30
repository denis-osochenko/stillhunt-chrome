/** The Excel side of set-up: the file dialogs, Chrome's permission question and the requests to the worker. */
import { MAX_NAME_LENGTH } from "@/config";
import type { StatusMode } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import type { PickedFile } from "../types";

type Files = Pick<Services, "files">;

/** A file that can't become the tracker; its message is the whole text for the user. */
export const isRefusal = (e: unknown): e is { message: string } =>
  (e as { code?: string } | null)?.code === "FileRefused";

/** Chrome does not let the worker read the file yet. */
export const isWithheld = (e: unknown): boolean =>
  (e as { code?: string } | null)?.code === "FileAccess";

/** Whether the file may be changed; a question that could not be asked counts as refused. */
export async function allowed(
  { files }: Files,
  file: PickedFile,
): Promise<boolean> {
  try {
    return await files.ask(file.fileId);
  } catch (e) {
    console.warn("Could not ask for file access", e);
    return false;
  }
}

const base = (file: PickedFile, discard: boolean) => ({
  type: "excel-file" as const,
  fileId: file.fileId,
  ...(discard ? { discardPending: true } : {}),
});

/** The `tracker.create` request for the file made in the save dialog. */
export const createRequest = (
  file: PickedFile,
  statusMode: StatusMode,
  discard: boolean,
) => ({ ...base(file, discard), statusMode });

/** The `tracker.open` request for a picked file. */
export const openRequest = (file: PickedFile, discard: boolean) => ({
  ...base(file, discard),
  name: file.name.slice(0, MAX_NAME_LENGTH),
});
