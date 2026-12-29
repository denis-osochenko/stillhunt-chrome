/** One row of the My details list (my-details HLD D10). */
import { oneLine, type Detail } from "@/tracker/details";

export type DetailField = "name" | "value";

let lastId = 0;

/** One detail on the page. It outlives a rename and a refresh, so its fields keep focus and typed text. */
export class DetailRow {
  readonly id = ++lastId;
  /** As in the sheet; null until the row is written. */
  saved = $state.raw<Detail | null>(null);
  name = $state("");
  value = $state("");
  error = $state("");
  errorField = $state<DetailField | null>(null);
  /** The field holds text that was not sent, or was refused. */
  typed = { name: false, value: false };
  /** What `saved` will be once everything sent is answered. */
  goal: Detail | null = null;
  busy = 0;
  /** Names it gives up with changes that are not answered yet. */
  leaves: string[] = [];
  /** Changes to one detail are sent one after another. */
  tail: Promise<unknown> = Promise.resolve();

  /** Shows `d`; text that was typed and not sent stays. */
  show(d: Detail): void {
    this.saved = d;
    this.goal = d;
    if (!this.typed.name) this.name = d.name;
    if (!this.typed.value) this.value = oneLine(d.value);
  }

  fail(field: DetailField, message: string): void {
    this.errorField = field;
    this.error = message;
  }

  clearError(): void {
    this.errorField = null;
    this.error = "";
  }
}
