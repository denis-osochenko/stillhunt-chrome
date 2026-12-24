/** The starting values of the onboarding controller's reactive state (it wraps them in `$state`). */
import type { TrackerPreview } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Folder, PickedFile, Result, Step } from "./types";

type Preview = { file: PickedFile; preview: TrackerPreview };

export const initialUi = () => ({
  // The silent Google check runs when the Google Sheets card is picked (PRD §4.1).
  checking: false,
  step: "storage" as Step,
  picking: false,
  pickingFolder: false,
  signingIn: false,
  switchingAccount: false,
  saving: false,
  error: null as { copy: ErrorCopy; backTo: Step } | null,
  discard: null as { count: number | null } | null,
  confirm: null as Preview | null,
  readOnly: null as Preview | null,
  /** The picked file whose change access Chrome refused (PRD §4.4). */
  permission: null as { file: PickedFile } | null,
  /** The file name of the profile's Excel tracker when this computer never opened it (PRD §7.3). */
  excelNote: null as string | null,
  result: null as Result | null,
});

export const initialForm = () => ({
  statusMode: "history" as StatusMode,
  name: trackerTitle(new Date()),
  folder: null as Folder | null,
});
