import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { orderOf, reorderDocument } from "../ops/order";
import { moveRowsRequests } from "./move-rows";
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
  return reorderDocument(sortDoc, order);
}
