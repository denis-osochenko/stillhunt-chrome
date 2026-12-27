/** Row ids of the My details list: a row keeps its id, and so its focus, when its name changes. */
import type { Detail } from "@/tracker/details";
import { fold } from "@/tracker/keys";

export function createRowIds() {
  let last = 0;
  /** Which row a name means, by its folded form. */
  let known: ReadonlyArray<{ key: string; id: number }> = [];

  const next = (): number => ++last;

  function set(name: string, id: number): void {
    const key = fold(name);
    known = [...known.filter((n) => n.key !== key), { key, id }];
  }

  /** The name does not mean this row any more, or never did. */
  function forget(name: string, id: number): void {
    known = known.filter((n) => n.key !== fold(name) || n.id !== id);
  }

  /** The list with its ids, each used once. */
  function assign(list: readonly Detail[]): Array<Detail & { id: number }> {
    const out: Array<Detail & { id: number }> = [];
    for (const d of list) {
      let id = known.find((n) => n.key === fold(d.name))?.id;
      if (id === undefined || out.some((o) => o.id === id))
        set(d.name, (id = next()));
      out.push({ id, ...d });
    }
    return out;
  }

  return { next, set, forget, assign };
}
