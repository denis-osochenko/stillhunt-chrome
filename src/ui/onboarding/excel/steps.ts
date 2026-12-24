/**
 * The Excel-file side of onboarding: every `services.files` call and request
 * builder (PRD §4.3, §4.4). Errors propagate to the flow; a closed dialog is
 * a `null`, not an error.
 */
import { MAX_NAME_LENGTH } from "@/config";
import type { StatusMode } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import { withDiscard, type PickedFile } from "../types";

type Files = Pick<Services, "files">;

/** The save dialog with the name filled in; null when it was closed (PRD §4.3). */
export const chooseSaveLocation = (
  { files }: Files,
  name: string,
): Promise<FileSystemFileHandle | null> => files.save(`${name.trim()}.xlsx`);

/** The `.xlsx`-only open dialog; null when it was closed (PRD §4.4). */
export const chooseWorkbook = ({ files }: Files) => files.open();

/** The `tracker.create` request writing a new tracker into the picked file. */
export const createRequest = (
  form: { statusMode: StatusMode; name: string },
  fileId: string,
  discard: boolean,
) =>
  withDiscard(
    { type: "excel-file" as const, statusMode: form.statusMode, fileId },
    discard,
  );

/** The `tracker.open` request for a picked Excel file; the name is the file name. */
export const openRequest = (file: PickedFile, discard: boolean) =>
  withDiscard(
    {
      type: "excel-file" as const,
      fileId: file.fileId,
      name: file.name.slice(0, MAX_NAME_LENGTH),
    },
    discard,
  );

/** The `tracker.inspect` params for a picked Excel file (PRD §4.4). */
export const inspectParams = (file: PickedFile) => ({
  fileId: file.fileId,
  type: "excel-file" as const,
});
