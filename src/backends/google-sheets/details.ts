/** Changes of the My details tab on a Google Sheet (my-details HLD §4). */
import {
  DETAILS_TITLE,
  type DetailChange,
  type RemovedDetail,
  type SavedCell,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import { changeDetails, type DetailsEdit } from "../ops/details-ops";
import { headerStyleRequests, textCellsRequest } from "./format-requests";
import type { SheetProperties } from "./mapping";
import {
  insertedRowRequests,
  updateRowCellsRequests,
  writeRowsRequest,
} from "./requests";
import type { SheetSession, State } from "./sheet-state";
import { nextSheetId } from "./side-tabs";

/** Fresh read (tab list and grid sizes included) → table op → one batchUpdate. */
export async function changeDetail(
  session: SheetSession,
  change: DetailChange,
  sending?: (retry: DetailChange) => Promise<void>,
): Promise<RemovedDetail | null> {
  const state = await session.read(true);
  const { edit, removed, retry } = changeDetails(
    state.doc.tables.details ?? [],
    change,
  );
  if (edit === null) return removed ?? null;
  const out =
    removed && edit.kind === "delete" && state.tabs.details
      ? {
          ...removed,
          cells: await enteredCells(
            session,
            state.tabs.details,
            edit.rowIndex,
            removed.cells ?? [],
          ),
        }
      : removed;
  const { requests, structural } = editRequests(state, edit);
  if (retry)
    await sending?.(
      retry.kind === "remove" && retry.tried && out
        ? { ...retry, tried: { ...retry.tried, detail: out } }
        : retry,
    );
  await session.batchUpdate(requests, structural);
  return out ?? null;
}

/** A row about to be removed, with its formulas: Undo must not turn them into their results. */
async function enteredCells(
  session: SheetSession,
  tab: SheetProperties,
  rowIndex: number,
  cells: SavedCell[],
): Promise<SavedCell[]> {
  const entered = (await session.values(tab, "FORMULA"))[rowIndex] ?? [];
  return cells.map((cell, i) => {
    const e = entered[i];
    // A text cell holding "=…" reads the same both ways; a formula reads as its result in `cells`.
    return typeof e === "string" && e.startsWith("=") && e !== cell
      ? { formula: e }
      : cell;
  });
}

function editRequests(
  state: State,
  edit: DetailsEdit,
): { requests: object[]; structural: boolean } {
  if (edit.kind === "create") return createRequests(state, edit.table);
  const tab = state.tabs.details;
  if (tab === undefined)
    throw new TrackerError("Unknown", "The My details tab is missing."); // a missing tab always gives `create`
  const { sheetId, gridProperties } = tab;
  const rowCount = gridProperties?.rowCount ?? Infinity;
  switch (edit.kind) {
    case "cells": {
      const width = Math.max(...edit.cells.map((c) => c.columnIndex)) + 1;
      const grow = growRequests(tab, edit.rowIndex + 1, width);
      return {
        requests: [
          ...grow,
          ...updateRowCellsRequests(
            sheetId,
            edit.rowIndex,
            edit.cells.map((c) => ({ col: c.columnIndex, value: c.value })),
          ),
        ],
        structural: grow.length > 0,
      };
    }
    case "delete":
      return {
        requests: [
          // Sheets refuses to delete the only row below a frozen header.
          ...growRequests(tab, 3, 0),
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: "ROWS",
                startIndex: edit.rowIndex,
                endIndex: edit.rowIndex + 1,
              },
            },
          },
        ],
        structural: true,
      };
    case "insert":
      return {
        // Past the end of the grid there is no row to insert before.
        requests: [
          ...growRequests(
            tab,
            edit.rowIndex >= rowCount ? edit.rowIndex + 1 : 0,
            edit.cells.length,
          ),
          ...insertedRowRequests(
            sheetId,
            edit.rowIndex,
            edit.cells,
            edit.rowIndex < rowCount,
          ),
        ],
        structural: true,
      };
  }
}

/** The whole tab: added when it is missing, filled in place when it is blank. */
function createRequests(
  state: State,
  table: Cell[][],
): { requests: object[]; structural: boolean } {
  const existing = state.tabs.details;
  const sheet = existing ?? {
    sheetId: nextSheetId(state),
    title: DETAILS_TITLE,
  };
  const width = Math.max(...table.map((r) => r.length));
  return {
    requests: [
      ...(existing
        ? growRequests(existing, table.length, width)
        : [{ addSheet: { properties: sheet } }]),
      ...headerStyleRequests(sheet.sheetId, width),
      textCellsRequest(sheet.sheetId, width),
      writeRowsRequest(sheet.sheetId, 0, 0, table),
    ],
    structural: true,
  };
}

/** Rows and columns the grid lacks for a write of this size; a user may have deleted the empty ones. */
function growRequests(
  tab: SheetProperties,
  rows: number,
  columns: number,
): object[] {
  const grid = tab.gridProperties;
  return (
    [
      ["ROWS", rows - (grid?.rowCount ?? rows)],
      ["COLUMNS", columns - (grid?.columnCount ?? columns)],
    ] as const
  ).flatMap(([dimension, length]) =>
    length > 0
      ? [{ appendDimension: { sheetId: tab.sheetId, dimension, length } }]
      : [],
  );
}
