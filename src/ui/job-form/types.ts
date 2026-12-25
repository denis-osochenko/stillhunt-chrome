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

const ADD_A_ROLE =
  "Change the company or title to add a different role. To update this one, ";

/** PRD §8.1 rows 6 and 7: the duplicate notice's hint; an Excel file has no link to its row. */
export function duplicateHint(
  where: "popup" | "board",
  word: "sheet" | "file",
): string {
  if (word === "sheet") return `${ADD_A_ROLE}edit its row in the sheet.`;
  return where === "popup"
    ? `${ADD_A_ROLE}find it on the board.`
    : `${ADD_A_ROLE}close this and open its card.`;
}
