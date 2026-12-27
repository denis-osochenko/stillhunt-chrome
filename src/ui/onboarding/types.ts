/** Shapes shared by the onboarding controller and its steps. */
import type { BackendType } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "excelChoice"
  | "excelNew"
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
  setTitle?: (title: string) => void;
  /** The tracker connected when set-up started. */
  current?: CurrentTracker;
}

export interface CurrentTracker {
  type: BackendType;
  id: string;
  name: string;
  /** An Excel tracker that was never opened on this computer (Excel storage PRD §7.3). */
  elsewhere?: boolean;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string; keepId?: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
