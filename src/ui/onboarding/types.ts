/** Shapes shared by the onboarding controller and its steps. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "excelNew"
  | "excelAccess"
  | "excelRefused"
  | "working"
  | "confirmOpen"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "sites"
  | "done"
  | "error";

export interface OnboardingOptions {
  /** The tracker connected now; null on a first set-up. */
  current?: TrackerSnapshot | null;
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
}

export type Storage = "excel" | "google-sheets";
export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
