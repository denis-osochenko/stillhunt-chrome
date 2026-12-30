/** Shapes shared by the onboarding controller and its steps. */
import type { BackendType } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { initialForm, initialUi } from "./initial-state";

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "excelChoose"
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

/** The tracker that is connected while set-up runs. */
export interface Current {
  backend: BackendType;
  name: string;
  /** An Excel file this computer has never opened. */
  notHere: boolean;
}

export interface OnboardingOptions {
  /** `storage` unless the tracker is a file this computer has never opened. */
  start?: "storage" | "excelChoose";
  /** null or absent: a first set-up, nothing to switch from. */
  current?: Current | null;
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
export type OnboardingUi = ReturnType<typeof initialUi>;
export type OnboardingForm = ReturnType<typeof initialForm>;
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
