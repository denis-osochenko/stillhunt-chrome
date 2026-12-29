/** The tracker in an .xlsx file: each call is one read and at most one replacement of the file (excel HLD §2). */
import { fileProblem, TrackerError } from "@/errors";
import { todayLocal } from "@/tracker/dates";
import { rowToCells, type NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { withFormulas, withTyped } from "../ops/formula-cells";
import * as rowOps from "../ops/row-ops";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import { lastJobRow } from "./document";
import { applyCellEdits, rowMove, setDate } from "./edit";
import { sameBytes, type TrackerFile } from "./file";
import { pointLink } from "./ooxml/links";
import { moveRows } from "./ooxml/moves";
import {
  addMissing,
  openTracker,
  orderOf,
  tidy,
  writeSideTab,
  type OpenTracker,
} from "./tidy";

/** excel HLD §3 X5. */
const TRIES = 3;

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Runs jobs on the file one after another, across every backend of it. */
  inOrder?: <T>(run: () => Promise<T>) => Promise<T>;
  /** Loads never write. */
  readOnly?: boolean;
  /** Put tabs, colour rules and dropdowns in place from load(), besides sorting (default true). */
  formatOnLoad?: boolean;
}

/** What a change did to the opened tracker; not `changed` means nothing is written. */
interface Change<T> {
  result: T;
  changed: boolean;
}

function resultOf(doc: TrackerDocument): LoadResult {
  const { schema, rows, unknownLabels } = ops.parseDocument(doc);
  return {
    schema,
    rows: withTyped(doc, withFormulas(doc, rows)),
    unknownLabels,
  };
}

/** The row's number once rows are in `order` (null: they stay). */
function finalRow(rowNumber: number, order: number[] | null): number {
  const at = order?.indexOf(rowNumber - 2) ?? -1;
  return at < 0 ? rowNumber : at + 2;
}

/** Moves the job rows of `t` into the order of `after`, the document once changed. */
function resort(t: OpenTracker, after: TrackerDocument): number[] | null {
  const order = orderOf(after);
  // The change may have made a job of a row below the others.
  const lastJob = Math.max(t.lastJob, lastJobRow(after.tables.main));
  const move = rowMove(t.tabs.main.title, lastJob, order);
  if (move) moveRows(t.wb, t.tabs.main, move);
  return order;
}

export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly inOrder: <T>(run: () => Promise<T>) => Promise<T>;
  private readonly readOnly: boolean;
  private readonly formatOnLoad: boolean;
  /** The file as last seen in order, so that an unchanged file is not parsed again. */
  private last: { bytes: Uint8Array; result: LoadResult } | null = null;

  constructor(
    private readonly file: TrackerFile,
    opts: ExcelBackendOptions = {},
  ) {
    this.today = opts.today ?? (() => todayLocal(new Date()));
    this.inOrder = opts.inOrder ?? ((run) => run());
    this.readOnly = opts.readOnly ?? false;
    this.formatOnLoad = opts.formatOnLoad ?? true;
  }

  /** excel HLD §2: read, check, change, look again, replace, read back. */
  private async change<T>(make: (t: OpenTracker) => Change<T>): Promise<{
    result: T;
    tracker: OpenTracker;
    bytes: Uint8Array;
    stamp: string;
  }> {
    for (let i = 0; i < TRIES; i++) {
      const { bytes, stamp } = await this.file.read();
      const tracker = await openTracker(bytes);
      const { result, changed } = make(tracker);
      if (!changed) return { result, tracker, bytes, stamp };
      const next = new Uint8Array(await tracker.wb.save());
      // Opened before it goes in place: a file that cannot be read again is never written.
      const saved = await openTracker(next);
      const written = await this.file.replace(bytes, next);
      if (written !== null)
        return { result, tracker: saved, bytes: next, stamp: written };
    }
    throw fileProblem("busy");
  }

  private tidy(t: OpenTracker): boolean {
    return tidy(t, { sortOnly: !this.formatOnLoad });
  }

  private write<T>(make: (t: OpenTracker) => Change<T>): Promise<T> {
    return this.inOrder(async () => {
      const { result, tracker, bytes } = await this.change(make);
      // The next load tidies what this change put out of place.
      const loaded = resultOrNull(tracker);
      this.last =
        loaded !== null && !this.tidy(tracker)
          ? { bytes, result: loaded }
          : null;
      return result;
    });
  }

  load(): Promise<LoadResult> {
    return this.inOrder(async () => {
      const known = this.last;
      if (known !== null) {
        const now = await this.file.read();
        if (sameBytes(now.bytes, known.bytes))
          return { ...known.result, fileStamp: now.stamp };
      }
      const { tracker, bytes, stamp } = await this.change((t) => {
        ops.parseDocument(t.doc); // SchemaInvalid
        return { result: undefined, changed: !this.readOnly && this.tidy(t) };
      });
      const result = resultOf(tracker.doc);
      this.last = { bytes, result };
      return { ...result, fileStamp: stamp };
    });
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.write((t) => {
      const today = this.today();
      const {
        doc: after,
        ref,
        fields: filled,
      } = ops.insertRow(t.doc, fields, today); // Duplicate / SchemaInvalid
      const { columns } = ops.parseDocument(t.doc).schema;
      const order = orderOf(after);
      const { main } = t.tabs;
      const move = rowMove(main.title, t.lastJob, order, 1);
      if (move) moveRows(t.wb, main, move);
      const rowNumber = finalRow(ref.rowNumber, order);
      const width = (t.doc.tables.main[0] ?? []).length;
      const dates = ops.DATE_COLUMNS.map((c) => columns[c]);
      rowToCells(filled, columns, width).forEach((value, col) => {
        if (value === null || value === "") return;
        if (dates.includes(col)) setDate(main, rowNumber, col, value);
        else main.set(rowNumber, col, value);
      });
      return { result: { ...ref, rowNumber }, changed: true };
    });
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.write((t) => {
      const {
        doc: after,
        result,
        edits,
      } = ops.setStatus(t.doc, ref, label, expected, this.today());
      if (!result.transition.changed) return { result, changed: false };
      applyCellEdits(t.tabs.main, edits);
      const rowNumber = finalRow(result.ref.rowNumber, resort(t, after));
      return {
        result: { ...result, ref: { ...result.ref, rowNumber } },
        changed: true,
      };
    });
  }

  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    try {
      return await this.write((t) => {
        const {
          doc: after,
          edits,
          ref: next,
        } = rowOps.updateCells(t.doc, ref, changes, expected);
        if (edits.length === 0) return { result: ref, changed: false };
        applyCellEdits(t.tabs.main, edits);
        const { Link } = ops.parseDocument(t.doc).schema.columns;
        for (const e of edits)
          if (e.columnIndex === Link)
            pointLink(
              t.wb,
              t.tabs.main,
              e.rowIndex + 1,
              e.columnIndex,
              String(e.value ?? ""),
            );
        const order = rowOps.resortsRows(changes) ? resort(t, after) : null;
        return {
          result: { ...next, rowNumber: finalRow(next.rowNumber, order) },
          changed: true,
        };
      });
    } catch (e) {
      // The shared rules speak of a sheet (Excel storage PRD §8.2).
      if (
        e instanceof TrackerError &&
        (e.code === "FormulaCell" || e.code === "TypedCell")
      )
        throw new TrackerError(
          e.code,
          e.message.replace("sheet", "file"),
          e.current,
        );
      throw e;
    }
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.write((t) => {
      const {
        doc: after,
        edits,
        ref: row,
      } = rowOps.undoStatus(t.doc, ref, undo, updatedOn, expected);
      applyCellEdits(t.tabs.main, edits);
      const rowNumber = finalRow(row.rowNumber, resort(t, after));
      return { result: { ...row, rowNumber }, changed: true };
    });
  }

  ensureSchema(): Promise<void> {
    return this.write((t) => ({ result: undefined, changed: addMissing(t) }));
  }

  ensureFormatting(): Promise<void> {
    return this.write((t) => ({ result: undefined, changed: tidy(t) }));
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.write((t) => ({
      result: undefined,
      changed: writeSideTab(
        t,
        "settings",
        ops.setStatusMode(t.doc, mode).tables.settings,
      ),
    }));
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.write((t) => ({
      result: undefined,
      changed: writeSideTab(
        t,
        "statuses",
        ops.addLabels(t.doc, defs).tables.statuses,
      ),
    }));
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.write((t) => ({
      result: undefined,
      changed: writeSideTab(
        t,
        "settings",
        ops.setSetting(t.doc, key, value).tables.settings,
      ),
    }));
  }
}

/** Null for a tracker without a header row, which some writes accept. */
function resultOrNull(t: OpenTracker): LoadResult | null {
  try {
    return resultOf(t.doc);
  } catch {
    return null;
  }
}
