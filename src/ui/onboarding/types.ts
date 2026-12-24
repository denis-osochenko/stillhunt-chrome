/** Shapes shared by the onboarding controller and its steps. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "chooseFile"
  | "newFile"
  | "fileRefused"
  | "accessRefused"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "working"
  | "confirmOpen"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "sites"
  | "done"
  | "error";

export type Storage = "excel-file" | "google-sheets";

export interface OnboardingOptions {
  /** The tracker connected when set-up began, if any. */
  snapshot?: TrackerSnapshot | null;
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
