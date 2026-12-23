/** Shapes shared by the onboarding controller and its steps. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** Where the tracker being set up lives (Excel PRD §4.1). */
export type Storage = "excel" | "google-sheets";

export type Step =
  | "storage"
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

export interface OnboardingOptions {
  onFinished?: () => void;
  onCancel?: () => void;
  /** The tracker the profile uses now, if any: what a switch leaves behind. */
  current?: TrackerSnapshot | null;
  setTitle?: (title: string) => void;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
