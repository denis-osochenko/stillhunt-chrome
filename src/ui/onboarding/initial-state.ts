/** The starting values of the onboarding controller's reactive state (it wraps them in `$state`). */
import type { BackendType, TrackerPreview } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Folder, PickedFile, Result, Step } from "./types";

type Preview = { file: PickedFile; preview: TrackerPreview };

export const initialUi = () => ({
  /** The silent Google sign-in check is running. */
  checking: false,
  step: "storage" as Step,
  storage: "excel-file" as BackendType,
  /** A picked Excel file set-up can't go on with: refused as a tracker (`message` says why), or Chrome was not allowed to change it (null). */
  fileProblem: null as { file: PickedFile; message: string | null } | null,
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
});
