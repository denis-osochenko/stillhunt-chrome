/** HLD §9: the heading (and tab title) of each onboarding step. */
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
    case "excelChoice":
      return "Create or open your Excel tracker";
    case "excelNew":
      return "New tracker";
    case "excelConfirm":
      return `Use “${c.confirmName}” as your tracker?`;
    case "excelProblem":
      return "This file can't be used";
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
export const loadProblemOf = (result: Result | null) =>
  result?.snapshot.error?.message ??
  (result?.snapshot.stale ? "The tracker could not be loaded." : null);
