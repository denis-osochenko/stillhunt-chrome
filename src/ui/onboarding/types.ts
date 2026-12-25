/** Shapes shared by the onboarding controller and its steps. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "newFile"
  | "fileRefused"
  | "working"
  | "confirmOpen"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "sites"
  | "done"
  | "error";

/** Where the tracker lives: a Google Sheet or an Excel file (PRD §4.1). */
export type Storage = "google-sheets" | "excel-file";

export interface OnboardingOptions {
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
  /** The page was opened to switch trackers (PRD §6). */
  switching?: boolean;
  /** The file name of a tracker that is not opened on this computer (PRD §7.3). */
  elsewhere?: string;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
/** A picked Excel file that cannot be used: `access` when Chrome refused the write permission. */
export type FileRefusal = {
  file: PickedFile;
  message: string;
  access: boolean;
};
