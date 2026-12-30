/** What set-up is started with; the shapes it shares with a storage's flow are in `ui/storage/types`. */
import type { Current, Step } from "@/ui/storage/types";

export type { Current };

export interface OnboardingOptions {
  /** `storage` unless the tracker is a file this computer has never opened. */
  start?: Step;
  /** null or absent: a first set-up, nothing to switch from. */
  current?: Current | null;
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
}
