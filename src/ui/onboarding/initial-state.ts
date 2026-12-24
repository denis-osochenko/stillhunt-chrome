/** The starting values of the onboarding controller's reactive state (it wraps them in `$state`). */
import type { BackendType, TrackerPreview } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Folder, PickedFile, Result, Step } from "./types";

type Preview = { file: PickedFile; preview: TrackerPreview };
type ErrorState = { copy: ErrorCopy; backTo: Step; pickAnother: boolean };

export const initialUi = () => ({
  checking: false,
  step: "storage" as Step,
  kind: "google-sheets" as BackendType,
  /** A tracker is connected, so choosing here switches it. */
  connected: false,
  /** The name of a tracker this computer has never opened. */
  notHere: null as string | null,
  picking: false,
  pickingFolder: false,
  signingIn: false,
  switchingAccount: false,
  error: null as ErrorState | null,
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
