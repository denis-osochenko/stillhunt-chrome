import * as ops from "../ops/table-ops";
import { writeRowsRequest } from "./requests";
import { text, type SheetSession } from "./sheet-state";
import {
  seedCategoriesRequests,
  sideTabRequests,
  withAdded,
} from "./side-tabs";

/** Adds the missing columns and side tabs, in one batchUpdate. */
export async function ensureSchema(session: SheetSession): Promise<void> {
  let state = await session.read(true); // fresh grid size
  const next = ops.ensureSchema(state.doc);
  const requests: object[] = [];
  let structural = false;
  const before = state.doc.tables.main[0] ?? [];
  const after = next.tables.main[0] ?? [];
  let first = 0;
  while (first < after.length && text(after[first]) === text(before[first]))
    first++;
  if (first < after.length) {
    const columnCount = state.main.gridProperties?.columnCount ?? after.length;
    if (after.length > columnCount) {
      requests.push({
        appendDimension: {
          sheetId: state.main.sheetId,
          dimension: "COLUMNS",
          length: after.length - columnCount,
        },
      });
      structural = true;
    }
    requests.push(
      writeRowsRequest(state.main.sheetId, 0, first, [after.slice(first)]),
    );
  }
  for (const tab of ["statuses", "settings"] as const) {
    const side = sideTabRequests(state, tab, next.tables[tab]);
    state = withAdded(state, side);
    if (side.added || side.requests.length > 0) {
      requests.push(...side.requests);
      structural ||= side.added;
    }
  }
  const categories = seedCategoriesRequests(state);
  requests.push(...categories.requests);
  structural ||= categories.added;
  await session.batchUpdate(requests, structural);
}
