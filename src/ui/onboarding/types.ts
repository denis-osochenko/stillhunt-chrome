/** Shapes shared by the onboarding controller and its steps. */
import type { BackendType } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export type Step =
  | "storage"
  | "excelChoice"
  | "excelNew"
  | "excelConfirm"
  | "excelProblem"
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
  /** The tracker connected now, if any: set-up then is a switch (excel PRD §6). */
  currentBackend?: BackendType | null;
  /** A stored Excel tracker this computer has no file for (excel PRD §7.3). */
  storedFile?: { name: string } | null;
}

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;
