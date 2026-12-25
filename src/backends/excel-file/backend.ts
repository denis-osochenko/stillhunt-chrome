/**
 * The Excel backend (excel HLD §5): every operation reads the file, applies the
 * shared table operation to a fresh document and writes the file once.
 */
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import { rowToCells, type NewRow } from "@/tracker/rows";
import { STATUSES_TITLE } from "@/tracker/tabs";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import type { SettingKey } from "@/tracker/settings";
import { todayLocal } from "@/tracker/dates";
import { TrackerError } from "@/errors";
import { withFormulas, withTyped } from "../ops/formula-cells";
import * as rowOps from "../ops/row-ops";
import * as ops from "../ops/table-ops";
import {
  DATE_COLUMNS,
  type CellEdit,
  type TrackerDocument,
} from "../ops/table-ops";
import { orderOf, reorderDocument } from "../ops/order";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import { readDocument } from "./document";
import { RowMap } from "./refs/row-map";
import { checkRows, moveRows } from "./refs/move-refs";
import { Workbook } from "./book/workbook";
import { fileError } from "./errors";
import { type TrackerFile } from "./file";
import {
  step,
  tidy,
  writeEdits,
  writeHeader,
  writeNewRow,
  writeSideTabs,
  writeTab,
  seeded,
  FORMULA_MESSAGE,
} from "./edits";
import { syncStatusDropdown } from "./rules";

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Seed the side tabs and bring the look up to date on load (default true). */
  formatOnLoad?: boolean;
}

/** Restarts of an operation when the file changed between its read and its write (excel HLD §5). */
const MAX_RESTARTS = 5;

/** Opens the workbook for an operation and checks that its rows can move (excel HLD §4.1). */
export async function openForEdit(bytes: Uint8Array): Promise<Workbook> {
  const book = await Workbook.open(bytes);
  checkRows(book);
  return book;
}

/** Job rows of a document: its last row, at least 1 (the header). */
const lastRow = (doc: TrackerDocument): number =>
  Math.max(1, doc.tables.main.length);

/** An edit on a formula cell is refused before anything is written (excel HLD §5). */
function refuseFormulas(
  doc: TrackerDocument,
  edits: readonly CellEdit[],
): void {
  if (edits.some((e) => doc.formulas?.has(`${e.rowIndex}:${e.columnIndex}`)))
    throw new TrackerError("FormulaCell", FORMULA_MESSAGE);
}

/** The Link column of a tracker document, as a column index. */
function linkColumnOf(doc: { tables: { main: Cell[][] } }): number | undefined {
  return mapHeader(doc.tables.main[0] ?? []).columns.Link;
}

/** The date columns of a header, as column indexes. */
function dateColumnsOf(header: Cell[]): number[] {
  const { columns } = mapHeader(header);
  return DATE_COLUMNS.map((c) => columns[c]).filter(
    (i): i is number => i !== undefined,
  );
}

/** excel HLD §5: one Excel file behind the backend interface. */
export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly formatOnLoad: boolean;

  constructor(
    private readonly file: TrackerFile,
    opts?: ExcelBackendOptions,
  ) {
    this.today = opts?.today ?? (() => todayLocal(new Date()));
    this.formatOnLoad = opts?.formatOnLoad ?? true;
  }

  currentStamp(): Promise<string> {
    return this.file.currentStamp();
  }

  lastStamp(): string | undefined {
    return this.file.lastStamp;
  }

  /**
   * Reads the file, runs `apply` on the workbook and writes the file once when
   * the workbook changed. A file replaced meanwhile starts the operation again.
   */
  private async edit<T>(apply: (book: Workbook) => T): Promise<T> {
    for (let restarts = 0; ; restarts++) {
      const bytes = await this.file.read();
      const book = await step(() => openForEdit(bytes));
      const result = await step(() => apply(book));
      if (!book.changed) return result;
      const saved = await step(() => book.save());
      if (await this.file.write(saved)) return result;
      if (restarts === MAX_RESTARTS) throw fileError("FileLocked");
    }
  }

  load(): Promise<LoadResult> {
    return this.edit((book) => {
      const stored = readDocument(book);
      let doc = this.formatOnLoad ? tidy(book, stored) : stored;
      const order = orderOf(doc);
      if (order !== null) {
        moveRows(book, new RowMap(lastRow(doc), false, order));
        doc = reorderDocument(ops.withSeedTabs(doc), order);
      }
      const parsed = ops.parseDocument(doc);
      return {
        schema: parsed.schema,
        rows: withTyped(doc, withFormulas(doc, parsed.rows)),
        unknownLabels: parsed.unknownLabels,
      };
    });
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const {
        doc: after,
        ref,
        fields: filled,
      } = ops.insertRow(doc, fields, this.today());
      const { schema } = ops.parseDocument(doc);
      const width = (doc.tables.main[0] ?? []).length;
      const cells = rowToCells(filled, schema.columns, width);
      // The new row takes the styles of the row that was row 2 (else the column's), read before the rows move.
      const main = book.main();
      const styles = Array.from({ length: width }, (_, c) =>
        main.styleAt(1, c),
      );
      const map = new RowMap(lastRow(doc), true, orderOf(after));
      const inserted = map.insertedRow ?? 2;
      moveRows(book, map);
      writeNewRow(
        book,
        inserted - 1,
        cells,
        styles,
        dateColumnsOf(doc.tables.main[0] ?? []),
      );
      return { ...ref, rowNumber: inserted };
    });
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const {
        doc: after,
        result,
        edits,
      } = ops.setStatus(doc, ref, label, expected, this.today());
      if (!result.transition.changed) return result;
      refuseFormulas(doc, edits);
      const map = new RowMap(lastRow(doc), false, orderOf(after));
      writeEdits(book, edits, linkColumnOf(doc));
      moveRows(book, map);
      return {
        ...result,
        ref: { ...result.ref, rowNumber: map.row(result.ref.rowNumber) },
      };
    });
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const {
        doc: after,
        edits,
        ref: next,
      } = rowOps.updateCells(doc, ref, changes, expected);
      if (edits.length === 0) return ref;
      refuseFormulas(doc, edits);
      const map = new RowMap(
        lastRow(doc),
        false,
        rowOps.resortsRows(changes) ? orderOf(after) : null,
      );
      writeEdits(book, edits, linkColumnOf(doc));
      moveRows(book, map);
      return { ...next, rowNumber: map.row(next.rowNumber) };
    });
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const {
        doc: after,
        edits,
        ref: row,
      } = rowOps.undoStatus(doc, ref, undo, updatedOn, expected);
      refuseFormulas(doc, edits);
      const map = new RowMap(lastRow(doc), false, orderOf(after));
      writeEdits(book, edits, linkColumnOf(doc));
      moveRows(book, map);
      return { ...row, rowNumber: map.row(row.rowNumber) };
    });
  }

  ensureSchema(): Promise<void> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const next = ops.ensureSchema(doc);
      writeHeader(book, doc.tables.main[0] ?? [], next.tables.main[0] ?? []);
      writeSideTabs(book, doc, next);
    });
  }

  ensureFormatting(): Promise<void> {
    return this.edit((book) => {
      const doc = readDocument(book);
      ops.ensureFormatting(doc); // SchemaInvalid without a Status column
      tidy(book, doc);
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const next = ops.setStatusMode(doc, mode);
      const statusCol = mapHeader(doc.tables.main[0] ?? []).columns.Status;
      // Single mode's dropdown reads Statuses: a missing tab is added with the seed first.
      if (
        mode === "single" &&
        statusCol !== undefined &&
        book.tab(STATUSES_TITLE) === undefined
      )
        writeTab(book, "statuses", [], seeded(doc).tables.statuses);
      writeTab(book, "settings", doc.tables.settings, next.tables.settings);
      if (statusCol !== undefined) syncStatusDropdown(book, statusCol, mode);
    });
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const next = ops.addLabels(doc, defs);
      writeTab(book, "statuses", doc.tables.statuses, next.tables.statuses);
    });
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.edit((book) => {
      const doc = readDocument(book);
      const next = ops.setSetting(doc, key, value);
      writeTab(book, "settings", doc.tables.settings, next.tables.settings);
    });
  }
}
