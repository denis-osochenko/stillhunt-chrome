/** any-status HLD §3.5: the state of an open status list: typed text, highlighted row, keys, closing. */
import { fold } from "@/tracker/keys";
import { listStatuses, type StatusQuery, type StatusRow } from "./options";

export type CloseReason = "pick" | "escape" | "away";

export interface ComboboxDeps {
  query: () => Omit<StatusQuery, "text">;
  /** `category` is passed for an "add" row only; "No status" is the label "". */
  onpick: (label: string, category?: string) => void;
  onclose: (why: CloseReason) => void;
}

export function createCombobox(deps: ComboboxDeps) {
  let text = $state("");
  /** The row the user highlighted or typed for, and where it was, as a sheet may repeat a status; null: the current status, whichever it is by now. */
  let chosen = $state.raw<{ row: StatusRow; index: number } | null>(null);
  const list = $derived(listStatuses({ ...deps.query(), text }));
  const active = $derived.by(() => {
    if (chosen === null) return list.start;
    const { row, index } = chosen;
    if (list.rows[index]?.id === row.id) return index;
    const moved = list.rows.findIndex((r) => r.id === row.id);
    if (moved >= 0) return moved;
    // Gone. Enter must not pick another row instead, unless it is the same status: somebody added it meanwhile.
    if (list.rows.some((r) => r.kind === "add")) return -1; // still not in the list
    return list.rows.findIndex(
      (r) => r.kind === "status" && fold(r.label) === fold(row.label),
    );
  });

  /** The highlight came from the pointer, so the list must not scroll under it. */
  let pointed = false;
  /** Why it closed: the box losing the focus afterwards says nothing more. */
  let closed: CloseReason | null = null;
  let leaving: ReturnType<typeof setTimeout> | undefined;

  function highlight(index: number, byPointer = false): void {
    const row = list.rows[index];
    pointed = byPointer;
    chosen = row ? { row, index } : null;
  }

  function close(why: CloseReason): void {
    if (closed !== null) return;
    closed = why;
    deps.onclose(why);
  }

  function pick(index: number): void {
    const row: StatusRow | undefined = list.rows[index];
    // A host may keep the list in sight after `away`: then its rows still work.
    if ((closed !== null && closed !== "away") || !row) return;
    closed = "pick";
    if (row.kind === "add") deps.onpick(row.label, row.category);
    else deps.onpick(row.kind === "none" ? "" : row.label);
    deps.onclose("pick");
  }

  function step(by: 1 | -1): void {
    const count = list.rows.length;
    if (count === 0) return;
    const from = active < 0 && by < 0 ? 0 : active; // nothing highlighted: in from the end
    highlight((from + by + count) % count);
  }

  /** Keys taken here never reach a form, dialog, panel or menu around the box. */
  function keydown(e: KeyboardEvent): void {
    if (e.isComposing) {
      e.stopPropagation(); // Esc cancels the word, not a panel around the box
      return;
    }
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey) {
      // The focus moves on and the blur closes the list; this closes it if the focus stays.
      leaving = setTimeout(() => close("away"));
      return;
    }
    if (["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "ArrowDown") step(1);
      else if (e.key === "ArrowUp") step(-1);
      else if (e.key === "Escape") close("escape");
      // A held Enter is the one that opened the list.
      else if (!e.repeat) pick(active);
    } else if (!e.ctrlKey && !e.metaKey) {
      e.stopPropagation();
    }
  }

  return {
    get text() {
      return text;
    },
    get list() {
      return list;
    },
    get active() {
      return active;
    },
    get pointed() {
      return pointed;
    },
    type(value: string): void {
      text = value;
      if (fold(value) !== "") return highlight(list.start);
      pointed = false;
      chosen = null;
    },
    hover(index: number): void {
      highlight(index, true);
    },
    pick,
    keydown,
    focused(): void {
      clearTimeout(leaving);
      closed = null;
    },
    away(): void {
      close("away");
    },
    destroy(): void {
      clearTimeout(leaving);
      closed = "pick";
    },
  };
}
