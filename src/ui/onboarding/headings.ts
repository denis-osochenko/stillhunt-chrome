/** HLD §9: the heading (and tab title) of each onboarding step. */
import {
  accessText,
  fileState,
  isFileTracker,
  problemText,
} from "@/ui/shared/file-state";
import type { Result, Step } from "./types";

export interface HeadingContext {
  confirmName: string;
  /** Pending writes the discard step would drop; null when unknown. */
  discardCount: number | null;
  loadProblem: boolean;
}

export function headingOf(step: Step, c: HeadingContext): string {
  switch (step) {
    case "storage":
      return "Where should your tracker live?";
    case "signIn":
      return "Connect your Google account";
    case "newOrExisting":
      return "Start a new tracker or use one you already have?";
    case "statusMode":
      return "How should statuses work?";
    case "newFile":
      return "New tracker";
    case "fileRefused":
      return "Can't use this file";
    case "working":
      return "Setting up your tracker";
    case "confirmOpen":
      return `Use “${c.confirmName}” as your tracker?`;
    case "readOnlyConfirm":
    case "readOnlyRefused":
      return "View-only spreadsheet";
    case "discard":
      return c.discardCount == null
        ? "Discard pending writes?"
        : `Discard ${c.discardCount} pending writes?`;
    case "sites":
      return "Show your tracker on job sites";
    case "done":
      return c.loadProblem ? "Connected, but not loaded" : "All set";
    case "error":
      return "Something went wrong";
  }
}

/**
 * Why a connected tracker did not load; null when it did. An Excel file gets
 * the same notice as the board and Settings (PRD §7.1, §7.2); Google keeps its own text.
 */
export const loadProblemOf = (result: Result | null): string | null => {
  if (result === null) return null;
  const s = result.snapshot;
  if (isFileTracker(s)) {
    const state = fileState(s);
    if (state === "problem") return problemText(s);
    if (state === "access") return accessText(s.source?.name ?? "", false);
  }
  return (
    s.error?.message ?? (s.stale ? "The tracker could not be loaded." : null)
  );
};
