/** HLD §9: the heading (and tab title) of each onboarding step. */
import { fileStateOf } from "@/ui/shared/file-state";
import type { Result, Step } from "./types";

export interface HeadingContext {
  confirmName: string;
  /** The Excel file picked; "" when there is none. */
  fileName: string;
  /** Pending writes the discard step would drop; null when unknown. */
  discardCount: number | null;
  loadProblem: boolean;
}

export function headingOf(step: Step, c: HeadingContext): string {
  switch (step) {
    case "storage":
      return "Where should your tracker live?";
    case "newFile":
      return "New tracker";
    case "filePermission":
      return `Allow changes to “${c.fileName}”`;
    case "fileRefused":
      return "Can't use this file";
    case "signIn":
      return "Connect your Google account";
    case "newOrExisting":
      return "Start a new tracker or use one you already have?";
    case "statusMode":
      return "How should statuses work?";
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

/** Why a connected tracker did not load; null when it did. */
export function loadProblemOf(result: Result | null): string | null {
  const s = result?.snapshot;
  const file = fileStateOf(s ?? null);
  // A file's error message is only the reason.
  if (file?.kind === "problem")
    return `Can't use “${file.name}”: ${file.reason}.`;
  return (
    s?.error?.message ?? (s?.stale ? "The tracker could not be loaded." : null)
  );
}
