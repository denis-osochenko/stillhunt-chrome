/** any-status HLD §3.6: the dropped card that is being named. Nothing is sent until the name is confirmed. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fold } from "@/tracker/keys";
import type { TrackerRow, TrackerSchema } from "@/tracker/types";
import { canWrite } from "@/ui/shared/can-write";
import { checkName } from "@/ui/statuses/options";
import { boardOrder } from "../model";

export interface NamingDeps {
  snapshot(): TrackerSnapshot | null;
  /** The shown schema (any-status HLD §3.4). */
  schema(): TrackerSchema | null;
  rowOf(key: string): TrackerRow | undefined;
  keyNow(key: string): string;
  move(
    key: string,
    label: string,
    category: string | undefined,
    expected: string[],
  ): Promise<void>;
}

interface Target {
  key: string;
  column: string;
  /** The job's chain when naming started: what the move expects, so a change made meanwhile is a conflict. */
  expected: string[];
}

export function createNaming(d: NamingDeps) {
  let target = $state.raw<Target | null>(null);
  /** Apart from `target`: the board is not rebuilt on every keystroke. */
  let text = $state("");
  const at = $derived(
    target === null
      ? null
      : { key: d.keyNow(target.key), column: target.column },
  );

  const hasColumn = (column: string): boolean => {
    const schema = d.schema();
    return schema !== null && boardOrder(schema).some((c) => c.name === column);
  };

  function confirm(strict: boolean): boolean {
    const t = target;
    const schema = d.schema();
    if (t === null) return true;
    const check = schema === null ? null : checkName(schema, text);
    if (check?.kind === "refused" && strict) return false;
    // Ended before the move: the blur that the move's own redraw causes finds nothing to do.
    target = null;
    if (check?.kind === "new")
      void d.move(d.keyNow(t.key), check.label, t.column, t.expected);
    else if (check?.kind === "exists")
      void d.move(d.keyNow(t.key), check.label, undefined, t.expected);
    return true;
  }

  return {
    /** Where the card stands; null when none is named. */
    get at() {
      return at;
    },
    get current(): { key: string; column: string; text: string } | null {
      return at === null ? null : { ...at, text };
    },
    start(key: string, column: string): void {
      const row = d.rowOf(key);
      if (row === undefined || !hasColumn(column)) return;
      if (!canWrite(d.snapshot())) return;
      // The same card on another column keeps what was typed for it.
      if (target !== null && fold(d.keyNow(target.key)) === fold(key)) {
        target = { ...target, column };
        return;
      }
      confirm(false); // another card: its box was left
      text = "";
      target = { key, column, expected: [...row.status] };
    },
    type(value: string): void {
      if (target !== null) text = value;
    },
    confirm,
    cancel(): void {
      target = null;
    },
    /** A new snapshot: the naming ends when its card or its column is gone, or nothing can be written. */
    prune(): void {
      if (target === null) return;
      if (
        d.rowOf(d.keyNow(target.key)) === undefined ||
        !hasColumn(target.column) ||
        !canWrite(d.snapshot())
      )
        target = null;
    },
  };
}
