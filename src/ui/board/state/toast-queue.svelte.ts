/** board HLD §7: the message queue; one message shows at a time, for 8 s. */
export interface Toast {
  id: number;
  text: string;
  /** The message carries an Undo button (a move just made). */
  undo: boolean;
}

const TOAST_MS = 8000;

export function createToasts(ms = TOAST_MS) {
  /** The first is the visible one. */
  let list = $state.raw<Toast[]>([]);
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Starts the timer of the visible message; the next one starts when it goes. */
  function arm() {
    clearTimeout(timer);
    timer = undefined;
    const head = list[0];
    if (head !== undefined) timer = setTimeout(() => dismiss(head.id), ms);
  }

  function dismiss(id: number) {
    const wasHead = list[0]?.id === id;
    list = list.filter((t) => t.id !== id);
    if (wasHead) arm();
  }

  return {
    get list() {
      return list;
    },
    get head(): Toast | null {
      return list[0] ?? null;
    },
    /** Returns the new message's id; an undo message takes the place of the previous one. */
    push(text: string, undo = false): number {
      const id = ++seq;
      const at = undo ? list.findIndex((t) => t.undo) : -1;
      const item = { id, text, undo };
      // A new move replaces the previous move's message, shown or waiting (PRD §7.5).
      if (at >= 0) list = list.map((t, i) => (i === at ? item : t));
      else list = [...list, item];
      if (at === 0 || list.length === 1) arm();
      return id;
    },
    dismiss,
    destroy() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
