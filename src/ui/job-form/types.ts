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

const HINT_START =
  "Change the company or title to add a different role. To update this one, ";

export const DUPLICATE_HINT = `${HINT_START}edit its row in the sheet.`;
/** A file tracker cannot be opened from here (Excel storage PRD §8.1). */
export const FILE_POPUP_HINT = `${HINT_START}find it on the board.`;
export const FILE_BOARD_HINT = `${HINT_START}close this and open its card.`;
