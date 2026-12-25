/** The starting values of the onboarding controller's reactive state (it wraps them in `$state`). */
import type { TrackerPreview } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Folder, PickedFile, Result, Step, Storage } from "./types";

type Preview = { file: PickedFile; preview: TrackerPreview };

export const initialUi = () => ({
  /** The silent sign-in check behind the Google Sheets card; hides every step. */
  checking: false,
  step: "storage" as Step,
  storage: "google-sheets" as Storage,
  /** The Excel file picked last, and why it was refused. */
  picked: null as PickedFile | null,
  fileProblem: "",
  picking: false,
  pickingFolder: false,
  signingIn: false,
  switchingAccount: false,
  error: null as { copy: ErrorCopy; backTo: Step } | null,
  discard: null as { count: number | null } | null,
  confirm: null as Preview | null,
  readOnly: null as Preview | null,
  result: null as Result | null,
});

export const initialForm = () => ({
  statusMode: "history" as StatusMode,
  name: trackerTitle(new Date()),
  folder: null as Folder | null,
  /** Excel: the new file's name, without `.xlsx`. */
  fileName: trackerTitle(new Date()),
});
