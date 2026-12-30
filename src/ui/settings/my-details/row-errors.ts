/** The errors under the rows as they will show; the rows follow when the pointer is up (my-details LLD §8.2). */
import type { Field, Row } from "./detail-rows";

export function createRowErrors(
  settle: (change: () => void) => void,
  find: (row: number) => Row | undefined,
) {
  const errors = new Map<number, { field: Field; text: string }>();

  function show(id: number): void {
    const row = find(id);
    const e = errors.get(id);
    if (row === undefined) return;
    row.error = e?.text ?? "";
    row.wrong = e?.field ?? null;
  }

  return {
    show,
    /** `field` null: the row is right. */
    set(id: number, field: Field | null, text = ""): void {
      if (field === null) errors.delete(id);
      else errors.set(id, { field, text });
      settle(() => show(id));
    },
    field: (id: number): Field | undefined => errors.get(id)?.field,
    clear: (): void => errors.clear(),
  };
}
