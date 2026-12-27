/** What the My details editor keeps of a row besides the list: unsent text, changes on their way, the last removal. */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailChange, RemovedDetail } from "@/tracker/details";

/** Text of a row that is not sent: `of` is the listed name, null for a new row. */
export interface Draft {
  row: number;
  of: string | null;
  name?: string;
  value?: string;
  nameError?: string;
  valueError?: string;
}

/** A change sent that the snapshot may not show yet. */
export interface Op {
  row: number;
  change: DetailChange;
  /** What later changes of the row name when they need this one. */
  ref: string;
  answer: Promise<WriteOutcome>;
  /** Its queue entry when it waits. */
  waiting?: string;
  /** The snapshot when the answer came: the next one shows the change, so this one ends. */
  settledOn?: TrackerSnapshot;
}

/** A removal the user can still take back. */
export interface Removal {
  row: number;
  detail: RemovedDetail;
  ref: string;
  failed?: boolean;
}

/** Later changes of the row address it by the name this one gives. */
export const givesName = ({ kind }: DetailChange): boolean =>
  kind === "add" || kind === "rename" || kind === "restore";

/** The text a change that failed goes back to the fields with, and the name its row is listed under (null: a new row; absent: the change does not say). */
export function heldBack(c: DetailChange): {
  text: Pick<Draft, "name" | "value">;
  listedAs?: string | null;
} {
  switch (c.kind) {
    case "add":
      return { text: { name: c.name, value: c.value }, listedAs: null };
    case "rename":
      return { text: { name: c.to }, listedAs: c.name };
    case "setValue":
      return { text: { value: c.value }, listedAs: c.name };
    default:
      return { text: {} };
  }
}
