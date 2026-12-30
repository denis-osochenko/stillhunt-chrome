import { orderOf } from "../ops/sorting";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { applyOrder, moveRowsRequests } from "./move-rows";
import type { SheetSession, State } from "./sheet-state";

/** Sorts the sheet's rows when out of order; the sorted document (formula and typed cells rekeyed with their rows), or null when already sorted. */
export async function sortRows(
  session: SheetSession,
  state: State,
): Promise<TrackerDocument | null> {
  const sortDoc = ops.withSeedTabs(state.doc);
  const order = orderOf(sortDoc);
  if (order === null) return null;
  await session.batchUpdate(moveRowsRequests(state.main.sheetId, order));
  const main = [
    sortDoc.tables.main[0] ?? [],
    ...applyOrder(sortDoc.tables.main.slice(1), order),
  ];
  const next: TrackerDocument = {
    ...sortDoc,
    tables: { ...sortDoc.tables, main },
  };
  const rekey = (key: string): string => {
    const [r, c] = key.split(":");
    const pos = order.indexOf(Number(r) - 1);
    return pos === -1 ? key : `${pos + 1}:${c}`;
  };
  if (sortDoc.formulas)
    next.formulas = new Set([...sortDoc.formulas].map(rekey));
  if (sortDoc.typed)
    next.typed = new Map([...sortDoc.typed].map(([k, v]) => [rekey(k), v]));
  return next;
}
