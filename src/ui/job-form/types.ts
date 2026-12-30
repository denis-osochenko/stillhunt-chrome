/** add-page HLD §5, board HLD §8.5, §10: the shared add form's contract. */
import type { Draft } from "@/service/contract/drafts";
import type { createJobForm } from "./controller.svelte";

export type { Draft };
export type Field =
  "company" | "title" | "link" | "status" | "salary" | "notes";
export type StatusKind =
  "idle" | "duplicate" | "adding" | "added" | "queued" | "failed";
export interface JobFormStatus {
  kind: StatusKind;
  text: string;
}

/** Where the form keeps its unsent edits: per tab in the popup, one slot on the board. */
export interface DraftAdapter {
  read(): Promise<Draft | null>;
  write(d: Draft): Promise<void>;
  drop(): Promise<void>;
}

export type JobFormController = ReturnType<typeof createJobForm>;

const OTHER_ROLE = "Change the company or title to add a different role.";
export const DUPLICATE_HINT = `${OTHER_ROLE} To update this one, edit its row in the sheet.`;
/** For an Excel tracker, which has no row to open: in the popup and in the board's dialog. */
export const FILE_DUPLICATE_HINTS = {
  popup: `${OTHER_ROLE} To update this one, find it on the board.`,
  board: `${OTHER_ROLE} To update this one, close this and open its card.`,
} as const;
