import { TrackerError } from "@/errors";
import { mapHeader } from "@/tracker/columns";
import { todayLocal } from "@/tracker/dates";
import type { NewRow } from "@/tracker/rows";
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
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import type { Workbook } from "../xlsx/workbook";
import {
  contentError,
  openWorkbook,
  readTracker,
  type Tracker,
} from "./document";
import {
  insertJob,
  seedCategories,
  seedSideTabs,
  sortJobs,
  writeEdits,
  writeHeader,
  writeSide,
} from "./edits";
import type { TrackerFile } from "./file";
import {
  addCategoryDropdown,
  format,
  syncDropdowns,
  syncStatusDropdown,
} from "./formatting";
import { accessFailure, Unusable } from "./problems";

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Update colours and dropdowns and seed tabs on load (default true). */
  formatOnLoad?: boolean;
  /** Sort the rows on load (default: the value of formatOnLoad). */
  sortOnLoad?: boolean;
}

/** How often a save starts again because the file changed under it. */
const TRIES = 3;

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Excel HLD §5, §6. Every method reads the file, and replaces it once when something changed. */
export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly formatOnLoad: boolean;
  private readonly sortOnLoad: boolean;
  /** The parsed form of the last file content seen; used again only for the same bytes. */
  private parsed: { bytes: Uint8Array; book: Workbook } | null = null;

  constructor(
    private readonly file: TrackerFile,
    opts: ExcelBackendOptions = {},
  ) {
    this.today = opts.today ?? (() => todayLocal(new Date()));
    this.formatOnLoad = opts.formatOnLoad ?? true;
    this.sortOnLoad = opts.sortOnLoad ?? this.formatOnLoad;
  }

  private async open(bytes: Uint8Array): Promise<Tracker> {
    const book =
      this.parsed && same(this.parsed.bytes, bytes)
        ? this.parsed.book
        : await openWorkbook(bytes);
    this.parsed = { bytes, book };
    return readTracker(book);
  }

  /** Reads, runs `change` on the workbook, and saves when it changed something. */
  private async run<T>(
    change: (t: Tracker) => T,
  ): Promise<{ result: T; stamp: string }> {
    for (let tries = 1; tries <= TRIES; tries++) {
      const { bytes, stamp } = await this.file.read();
      let book: Workbook | undefined;
      let result: T;
      try {
        const tracker = await this.open(bytes);
        book = tracker.book;
        result = change(tracker);
      } catch (e) {
        // A half-made change must not be there when the next read finds the same bytes.
        if (book === undefined || book.pkg.dirty()) this.parsed = null;
        const cause = contentError(e);
        if (cause instanceof Unusable)
          throw cause.problem(await this.file.name());
        throw cause;
      }
      if (!book.pkg.dirty()) return { result, stamp };
      this.parsed = null;
      const next = await book.save().catch(async (e: unknown) => {
        throw accessFailure(await this.file.name(), e, true);
      });
      const saved = await this.file.replace(next, stamp);
      if (saved === null) continue;
      this.parsed = { bytes: next, book };
      return { result, stamp: saved };
    }
    throw await this.file.busy();
  }

  private async change<T>(change: (t: Tracker) => T): Promise<T> {
    return (await this.run(change)).result;
  }

  async load(): Promise<LoadResult> {
    const { result, stamp } = await this.run((t) => this.tidy(t).doc);
    const { schema, rows, unknownLabels } = ops.parseDocument(result);
    return {
      schema,
      rows: withTyped(result, withFormulas(result, rows)),
      unknownLabels,
      fileStamp: stamp,
    };
  }

  /** Seeds missing or blank side tabs; returns the tracker as it is then. */
  private seeded(t: Tracker): Tracker {
    const isNew = t.side.statuses === undefined;
    seedSideTabs(t);
    if (!t.book.pkg.dirty()) return t;
    const now = readTracker(t.book, false);
    if (isNew) addCategoryDropdown(now);
    return now;
  }

  /** Adds missing tabs, updates colours and dropdowns, sorts: whatever is out of place (Excel PRD §5). */
  private tidy(start: Tracker): Tracker {
    let t = start;
    // SchemaInvalid before anything is written: without its columns this is not a tracker.
    ops.parseDocument(t.doc);
    const now = (): Tracker =>
      t.book.pkg.dirty() ? readTracker(t.book, false) : t;
    if (this.formatOnLoad) {
      t = this.seeded(t);
      format(t);
      t = now();
    }
    if (this.sortOnLoad) {
      sortJobs(t);
      t = now();
    }
    return t;
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.change((t) => {
      const { doc, ref } = ops.insertRow(t.doc, fields, this.today());
      return { ...ref, rowNumber: insertJob(t, doc) };
    });
  }

  /** A status the user calculates is never replaced by a text. */
  private refuseFormula(t: Tracker, edits: readonly ops.CellEdit[]): void {
    const { Status } = mapHeader(t.doc.tables.main[0] ?? []).columns;
    for (const e of edits)
      if (
        e.columnIndex === Status &&
        t.doc.formulas?.has(`${e.rowIndex}:${e.columnIndex}`)
      )
        throw new TrackerError(
          "FormulaCell",
          "This cell holds a formula in the file.",
        );
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.change((t) => {
      const { result, edits } = ops.setStatus(
        t.doc,
        ref,
        label,
        expected,
        this.today(),
      );
      if (!result.transition.changed) return result;
      this.refuseFormula(t, edits);
      const map = writeEdits(t, edits, true);
      const rowNumber = map.row(result.ref.rowNumber);
      return { ...result, ref: { ...result.ref, rowNumber } };
    });
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.change((t) => {
      const { edits, ref: next } = rowOps.updateCells(
        t.doc,
        ref,
        changes,
        expected,
      );
      const map = writeEdits(t, edits, rowOps.resortsRows(changes));
      return { ...next, rowNumber: map.row(next.rowNumber) };
    });
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.change((t) => {
      const { edits, ref: row } = rowOps.undoStatus(
        t.doc,
        ref,
        undo,
        updatedOn,
        expected,
      );
      this.refuseFormula(t, edits);
      const map = writeEdits(t, edits, true);
      return { ...row, rowNumber: map.row(row.rowNumber) };
    });
  }

  ensureSchema(): Promise<void> {
    return this.change((t) => {
      // Text beside the jobs also keeps a column from getting a header.
      const all = {
        ...t.doc,
        tables: { ...t.doc.tables, main: t.main.table() },
      };
      const { main } = ops.ensureSchema(all).tables;
      writeHeader(t, main[0] ?? []);
      this.seeded(t);
    });
  }

  ensureFormatting(): Promise<void> {
    return this.change((t) => {
      const { schema } = ops.parseDocument(t.doc);
      if (schema.columns.Status === undefined)
        throw new TrackerError(
          "SchemaInvalid",
          'The tracker has no "Status" column.',
        );
      format(this.seeded(t));
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.change((t) => {
      const next = ops.setStatusMode(t.doc, mode);
      writeSide(t, "settings", next.tables.settings);
      const { Status } = mapHeader(t.doc.tables.main[0] ?? []).columns;
      if (Status === undefined) return;
      // The dropdown needs the tab it lists.
      const now =
        mode === "single" && !t.side.statuses
          ? this.seeded(readTracker(t.book, false))
          : t;
      syncStatusDropdown(now, Status, mode);
    });
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.change((t) => {
      writeSide(t, "statuses", ops.addLabels(t.doc, defs).tables.statuses);
      const isNew = t.side.statuses === undefined;
      const now = readTracker(t.book, false);
      if (isNew) {
        seedCategories(now);
        addCategoryDropdown(readTracker(t.book, false));
      }
      if (this.formatOnLoad) format(this.seeded(now));
      else syncDropdowns(now);
    });
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.change((t) => {
      const next = ops.setSetting(t.doc, key, value);
      writeSide(t, "settings", next.tables.settings);
    });
  }
}
