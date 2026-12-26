// my-details HLD §7: what the user has typed in the rows and what is wrong with it, by row id.
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import type { Field, Row, Typed } from "./row-list";

export function createRowTexts() {
  /** Text that differs from the saved one. */
  const typed = new SvelteMap<number, Typed>();
  const errors = new SvelteMap<number, Row["error"]>();
  /** "id:field" of a text not written because the other field has an error. */
  const held = new SvelteSet<string>();
  /** "id:field" being written: the saved text is in doubt, so typed text is kept. */
  const sending = new SvelteSet<string>();

  function untype(id: number, field: Field): void {
    typed.set(id, { ...typed.get(id), [field]: undefined });
  }

  return {
    typed,
    errors,
    held,
    sending,
    untype,
    /** After a save: text typed since then stays. */
    clearTyped(id: number, field: Field, sent: string | undefined): void {
      if (typed.get(id)?.[field] === sent) untype(id, field);
    },
    setError(id: number, field: Field, text: string): void {
      errors.set(id, { field, text });
    },
    forget(id: number): void {
      typed.delete(id);
      errors.delete(id);
      held.delete(`${id}:name`);
      held.delete(`${id}:value`);
    },
    clear(): void {
      for (const all of [typed, errors, held, sending]) all.clear();
    },
  };
}
