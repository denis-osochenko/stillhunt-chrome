/** board HLD §7 Panel: the save state machine of one editable cell (PRD §7.3 Conflict). */
import { describeError } from "@/ui/shared/error-text";
import type { EditResult } from "../state/edits";
import { PANEL_DUPLICATE_HINT } from "./panel-text";

/** `expected` is the value the edit started from. */
export type SaveFn = (
  text: string,
  expected: string,
  at?: string,
) => Promise<EditResult>;

/** What a field's `check` finds wrong with a text: a duplicate row, another reason, or nothing. */
export type CheckResult = { duplicate: true } | { error: string } | null;

export interface FieldEditOptions {
  /** The cell as the board shows it now. */
  value: () => string;
  limit: number;
  check: () => ((text: string) => CheckResult) | undefined;
  save: () => SaveFn;
  useMine: () => (text: string) => Promise<EditResult>;
}

export function createFieldEdit(o: FieldEditOptions) {
  let draft = $state(o.value());
  /** The cell as it was when the edit began: sent as `expected`, so a sheet edit made meanwhile is a conflict. */
  let base = $state(o.value());
  /** A save is in flight: the board's value is in motion (applied, then reverted on failure). */
  let busy = false;
  /** The field lost focus while a save was in flight: save again when it answers. */
  let again: SaveFn | null = null;
  /** The last value seen: the field may outlive its row while a save answers. */
  let latest = o.value();
  let error = $state<string | null>(null);
  /** `error` is the duplicate notice. */
  let duplicate = $state(false);
  let mine = $state<string | null>(null);

  /** A re-read updates the field while nothing is typed in it; typed text is kept. */
  function sync(v: string) {
    latest = v;
    if (busy || v === base) return;
    if (draft === base) {
      draft = v;
      base = v;
    }
  }

  async function send(
    go: () => Promise<EditResult>,
    text: string,
    chosen = false,
  ) {
    busy = true;
    let r: EditResult;
    let next: SaveFn | null;
    try {
      r = await go();
    } catch (e) {
      // A save that throws settles like a failed one: the queued blur still runs.
      r = { error: describeError(e).message };
    } finally {
      busy = false;
      next = again;
      again = null;
    }
    settle(r, text, chosen);
    // The row may have been re-keyed by this save (Company, Title): the follow-up goes to that key.
    if (next !== null) await commit(next, "key" in r ? r.key : undefined);
  }

  function settle(r: EditResult, text: string, chosen: boolean) {
    duplicate = false;
    if ("ok" in r) {
      error = null;
      mine = null;
      // "Use my text": the field shows the text that was saved, not the sheet's old value.
      if (chosen && draft === base) draft = text;
      base = text;
    } else if ("conflict" in r) {
      // Text typed while the save was in flight is the one to keep.
      mine = draft !== text && draft !== base ? draft : text;
      error = null;
      draft = r.conflict;
      base = r.conflict;
    } else error = r.error;
  }

  async function commit(using: SaveFn = o.save(), at?: string) {
    const text = draft;
    if (busy) {
      again = using;
      return;
    }
    if (text === base) return;
    if (text === latest) {
      base = text;
      return;
    }
    const bad: CheckResult =
      text.length > o.limit
        ? { error: `Too long: ${o.limit} characters at most.` }
        : (o.check()?.(text) ?? null);
    duplicate = bad !== null && "duplicate" in bad;
    if (bad !== null) {
      error = "duplicate" in bad ? PANEL_DUPLICATE_HINT : bad.error;
      return;
    }
    error = null;
    await send(() => using(text, base, at), text);
  }

  async function keepMine() {
    if (mine === null) return;
    const text = mine;
    await send(() => o.useMine()(text), text, true);
  }

  return {
    get draft() {
      return draft;
    },
    set draft(v: string) {
      draft = v;
    },
    /** The field holds text the board does not have: not saved yet, or its save failed. */
    get unsaved() {
      return draft !== base;
    },
    get error() {
      return error;
    },
    get duplicate() {
      return duplicate;
    },
    get mine() {
      return mine;
    },
    sync,
    commit,
    keepMine,
  };
}
