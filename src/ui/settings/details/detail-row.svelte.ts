/** my-details HLD §6: one row of the list in Settings → My details. */
import { oneLine } from "@/tracker/details";
import type { Detail } from "@/tracker/types";

/** A write under way, or written but not in a load yet: loads leave the row alone. */
export interface Hold {
  /** Names the sheet may have for this row now. */
  names: string[];
  inflight: boolean;
  queued: boolean;
  /** `loadedAt` of the newest load when the write began. */
  since: number;
}

/** What the fields show: an input drops line breaks, which the sheet can have. */
export const shown = (d: Detail): Detail => ({
  name: oneLine(d.name),
  value: oneLine(d.value),
});

let nextId = 1;

/** One row of the list: what the sheet has, and what its two fields hold. */
export class Row {
  readonly id = nextId++;
  /** Null for a row that is not in the sheet yet. */
  saved = $state.raw<Detail | null>(null);
  name = $state("");
  value = $state("");
  error = $state("");
  /** The field the error is about; null when it is about the write. */
  wrong = $state<"name" | "value" | null>(null);
  /** Removed: out of sight, and out of the list once the sheet agrees. */
  gone = $state(false);
  /** The texts last sent and not answered: Enter and then leaving the field is one write. */
  sent: Detail | null = null;
  hold: Hold | null = null;

  constructor(saved: Detail | null) {
    this.saved = saved;
    if (saved) this.show(saved);
  }

  /** Puts the detail's texts in the fields. */
  show(d: Detail): void {
    ({ name: this.name, value: this.value } = shown(d));
  }

  get current(): Detail | null {
    return this.sent ?? this.saved;
  }
  /** A new row without a name and a value: nothing to keep. */
  get blank(): boolean {
    return (
      this.current === null &&
      oneLine(this.name) === "" &&
      oneLine(this.value) === ""
    );
  }
  get sheetNames(): string[] {
    return this.hold?.names ?? (this.saved ? [this.saved.name] : []);
  }
  fail(error: string, wrong: Row["wrong"] = null): void {
    this.error = error;
    this.wrong = error === "" ? null : wrong;
  }
  /** Takes over what the sheet has; a field with other text typed in it keeps that text. */
  refresh(d: Detail): void {
    const was = this.saved;
    this.saved = d;
    if (was === null) return;
    const [before, now] = [shown(was), shown(d)];
    if (now.name !== before.name && oneLine(this.name) === before.name)
      this.name = now.name;
    if (now.value !== before.value && oneLine(this.value) === before.value)
      this.value = now.value;
  }
}
