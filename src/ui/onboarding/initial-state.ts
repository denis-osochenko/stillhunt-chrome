/** The starting values of the onboarding controller's reactive state (it wraps them in `$state`). */
import type { BackendType, TrackerPreview } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Folder, PickedFile, Result, Step } from "./types";

type Preview = { file: PickedFile; preview: TrackerPreview };

export const initialUi = (step: Step) => ({
  /** The silent sign-in check that follows the choice of Google Sheets. */
  checking: false,
  step,
  picking: false,
  pickingFolder: false,
  signingIn: false,
  switchingAccount: false,
  error: null as { copy: ErrorCopy; backTo: Step } | null,
  discard: null as { count: number | null } | null,
  /** Where the tracker being set up will live. */
  storage: (step === "excelChoose" ? "excel" : null) as BackendType | null,
  /** The Excel file that still needs access. */
  file: null as PickedFile | null,
  /** Why an Excel file was refused. */
  refused: "",
  confirm: null as Preview | null,
  readOnly: null as Preview | null,
  result: null as Result | null,
});

export const initialForm = () => ({
  statusMode: "history" as StatusMode,
  name: trackerTitle(new Date()),
  folder: null as Folder | null,
});
