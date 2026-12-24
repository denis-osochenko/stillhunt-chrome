/** Shapes and small shared helpers for the onboarding controller, its steps and the request builders. */
import type { BackendType } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "excelChoice"
  | "excelForm"
  | "permissionRefused"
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
  /** Opened from Settings' Switch: the storage step explains what switching does (PRD §6). */
  switching?: boolean;
}

export type Folder = { folderId: string; name: string };
/** A file the user picked; `type` defaults to Google Sheets and is `"excel-file"` for a local workbook (PRD §4.4). */
export type PickedFile = {
  fileId: string;
  name: string;
  type?: BackendType;
};
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
/** Adds `discardPending` to a create/open request when the user agreed to drop queued writes. */
export const withDiscard = <T extends object>(p: T, d: boolean) =>
  d ? { ...p, discardPending: true } : p;
