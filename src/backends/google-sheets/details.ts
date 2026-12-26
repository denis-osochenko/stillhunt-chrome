/**
 * my-details HLD §5: the writes of the My details tab. Each detail write is one
 * fresh read, the pure op (ops/details-ops.ts) and one batchUpdate.
 */
import { TrackerError } from "@/errors";
import type { DetailChange, DetailResult } from "../ops/details-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { writeRowsRequest } from "./requests";
import { SheetSession, type State } from "./sheet-state";
import { sideTabRequests } from "./side-tabs";

/** Requests for one change, and whether the grid changes (the metadata cache must go). */
export function detailRequests(
  state: State,
  change: DetailChange,
): { requests: object[]; structural: boolean } {
  if (change.kind === "table") {
    const side = sideTabRequests(state, "details", change.table);
    return { requests: side.requests, structural: side.added };
  }
  // A change to rows exists only on an initialised tab, which this read has.
  const sheet = state.tabs.details;
  if (sheet === undefined)
    throw new TrackerError("Unknown", "The My details tab is missing.");
  const sheetId = sheet.sheetId;
  const row = change.rowIndex;
  if (change.kind === "cell")
    return {
      requests: [writeRowsRequest(sheetId, row, change.col, [[change.value]])],
      structural: false,
    };
  if (change.kind === "delete")
    return {
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: "ROWS",
              startIndex: row,
              endIndex: row + 1,
            },
          },
        },
      ],
      structural: false,
    };
  const write = writeRowsRequest(sheetId, row, 0, [
    [change.name, change.value],
  ]);
  if (change.kind === "append") {
    // Past the grid's last row the sheet needs more rows first.
    const rows = sheet.gridProperties?.rowCount;
    const grow =
      rows !== undefined && row >= rows
        ? [
            {
              appendDimension: {
                sheetId,
                dimension: "ROWS",
                length: row + 1 - rows,
              },
            },
          ]
        : [];
    return {
      requests: [...grow, write],
      structural: grow.length > 0,
    };
  }
  // insert: the new row takes the place of the one below, which moves down.
  return {
    requests: [
      {
        insertDimension: {
          range: {
            sheetId,
            dimension: "ROWS",
            startIndex: row,
            endIndex: row + 1,
          },
          inheritFromBefore: false,
        },
      },
      write,
    ],
    structural: false,
  };
}

/**
 * Runs one detail op as a write: a fresh read, the op on it, then one
 * batchUpdate. A change the op leaves out writes nothing.
 */
export function detailWrite(
  session: SheetSession,
  op: (doc: TrackerDocument) => DetailResult,
): Promise<void> {
  return session.retryStale(async () => {
    const state = await session.read();
    const { change } = op(state.doc); // TrackerError: nothing is written
    if (change === null) return;
    const { requests, structural } = detailRequests(state, change);
    await session.batchUpdate(requests, structural);
  });
}
