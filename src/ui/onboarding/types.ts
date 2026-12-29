/** Shapes shared by the onboarding controller and its steps. */
import type { BackendType } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "newFile"
  | "filePermission"
  | "fileRefused"
  | "working"
  | "confirmOpen"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "sites"
  | "done"
  | "error";

export type Elsewhere = { id: string; name: string };

export interface OnboardingOptions {
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
  /** The tracker is an Excel file this computer never opened: the connection's id and the file's name (Excel storage PRD §7.3). */
  elsewhere?: Elsewhere | undefined;
  /** Set-up was opened to switch trackers; `from` is where the current one lives. */
  switching?: { from: BackendType } | undefined;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
