/** Shapes shared by the onboarding controller and its steps. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "working"
  | "confirmOpen"
  | "fileProblem"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "sites"
  | "done"
  | "error";

export interface OnboardingOptions {
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
  /** The tracker in use when set-up starts; null for a first set-up. */
  current?: TrackerSnapshot | null;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
