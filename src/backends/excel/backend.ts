/**
 * The Excel file backend (Excel HLD §3). Every method reads the file, checks it
 * can be kept, runs the same table op as the other backends and writes the file
 * back whole.
 */
import { TrackerError } from "@/errors";
import { localDateToSerial, todayLocal } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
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
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import { FileError, noFileError, problemError } from "./file";
import {
  fileStamp,
  readContent,
  StaleFile,
  writeContent,
  type FileHandleLike,
} from "./file";
import { relink } from "./links";
import { checkKeepable, lastJobRow, moveRows } from "./references";
import {
  format,
  orderOf,
  seedSideTabs,
  sortRows,
  statusDropdown,
  tidy,
  writeTable,
} from "./tidy";
import { SETTINGS_TITLE, STATUSES_TITLE, Workbook } from "./workbook";

const ATTEMPTS = 3;

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Put the colour rules and dropdowns right on a read (default true). */
  formatOnLoad?: boolean;
}

interface Change<T> {
  value: T;
  /** False: nothing to save. */
  changed: boolean;
}

/** Errors of the sheet-shaped ops, in the words an Excel file needs. */
function inFileWords(e: unknown): unknown {
  if (!(e instanceof TrackerError)) return e;
  if (e.code === "FormulaCell")
    return new TrackerError(e.code, "This cell holds a formula in the file.");
  if (e.code === "TypedCell")
    return new TrackerError(
      e.code,
      "This cell holds a number or a date in the file. Edit it there.",
    );
  return e;
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function resultOf(doc: ops.TrackerDocument): LoadResult {
  const { schema, rows, unknownLabels } = ops.parseDocument(doc);
  return {
    schema,
    rows: withTyped(doc, withFormulas(doc, rows)),
    unknownLabels,
  };
}

/**
 * Puts the op's cell edits into the main tab; dates become serials with a date
 * format, and hyperlinks follow the new text. `doc` is the file before them.
 */
async function applyEdits(
  book: Workbook,
  doc: ops.TrackerDocument,
  edits: ops.CellEdit[],
): Promise<void> {
  const sheet = book.sheet(book.main);
  const linkColumn = ops.parseDocument(doc).schema.columns.Link;
  for (const e of edits) {
    writeCell(book, e.rowIndex + 1, e.columnIndex, e.value, e.isDate);
    await relink(book, {
      row: e.rowIndex + 1,
      col: e.columnIndex,
      before: String(doc.tables.main[e.rowIndex]?.[e.columnIndex] ?? ""),
      after: String(e.value ?? ""),
      address: e.columnIndex === linkColumn,
    });
  }
  sheet.touch();
}

function writeCell(
  book: Workbook,
  row: number,
  col: number,
  value: Cell,
  isDate: boolean,
): void {
  const sheet = book.sheet(book.main);
  if (!isDate || typeof value !== "string" || value === "") {
    sheet.write(row, col, value);
    return;
  }
  sheet.write(row, col, book.fromSerial(localDateToSerial(value)));
  const cell = sheet.ensureCell(row, col);
  const style = sheet.styleOf(cell);
  if (!book.styles.isDate(style))
    sheet.setStyle(cell, book.styles.derive(style, { date: true }));
}

export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly formats: boolean;
  /** The last content found tidy, and what it read as. */
  private cache: { bytes: Uint8Array; result: LoadResult } | undefined;
  /** The file as last seen: its stamp, or the code of the failure. */
  private seen: string | undefined;

  constructor(
    private readonly handle: () => Promise<FileHandleLike | null>,
    private readonly name: string,
    opts?: ExcelBackendOptions,
  ) {
    this.today = opts?.today ?? (() => todayLocal(new Date()));
    this.formats = opts?.formatOnLoad ?? true;
  }

  private async open(): Promise<FileHandleLike> {
    const handle = await this.handle();
    if (!handle) throw noFileError(this.name);
    return handle;
  }

  /** Runs `fn` with the handle, naming the file in any failure. */
  private async using<T>(
    fn: (handle: FileHandleLike) => Promise<T>,
  ): Promise<T> {
    try {
      return await fn(await this.open());
    } catch (e) {
      const error = this.named(e);
      if (error instanceof TrackerError) {
        if (error.code === "FileProblem" || error.code === "FileAccess")
          this.seen ??= `!${error.code}`;
        throw error;
      }
      console.warn("Could not use the Excel file", e);
      throw problemError(this.name, new FileError("unreadable"));
    }
  }

  private named(e: unknown): unknown {
    if (e instanceof FileError) return problemError(this.name, e);
    if (e instanceof StaleFile)
      return problemError(this.name, new FileError("busy"));
    return inFileWords(e);
  }

  /** Reads the file; `seen` then tells whether it has changed since. */
  private async read(handle: FileHandleLike) {
    this.seen = undefined;
    const content = await readContent(handle);
    this.seen = content.stamp;
    return content;
  }

  /** True when the file is no longer what was last read or written. */
  async changed(): Promise<boolean> {
    let now: string;
    try {
      const handle = await this.handle();
      if (!handle) return false;
      now = await fileStamp(handle);
    } catch (e) {
      now = `!${e instanceof FileError ? "FileProblem" : "FileAccess"}`;
    }
    return this.seen !== now;
  }

  load(): Promise<LoadResult> {
    return this.using(async (handle) => {
      for (let attempt = 1; ; attempt++) {
        const { bytes, stamp } = await this.read(handle);
        if (this.cache && same(this.cache.bytes, bytes))
          return structuredClone(this.cache.result);
        const book = await Workbook.open(bytes);
        await checkKeepable(book);
        // A file that does not read cleanly is not written.
        this.requireColumns(book);
        const changed = await tidy(book, this.formats);
        const result = resultOf(book.document());
        let saved = bytes;
        if (changed) {
          saved = await book.save();
          try {
            this.seen = await writeContent(handle, saved, stamp);
          } catch (e) {
            if (e instanceof StaleFile && attempt < ATTEMPTS) continue;
            throw e;
          }
        }
        this.cache = { bytes: saved, result: structuredClone(result) };
        return result;
      }
    });
  }

  /** SchemaInvalid without the columns a tracker needs. */
  private requireColumns(book: Workbook): void {
    ops.parseDocument(book.document());
  }

  /**
   * Reads, changes and saves. A file changed by another program meanwhile is
   * read again, so its changes are kept and conflicts with them refused.
   */
  private write<T>(
    change: (book: Workbook, doc: ops.TrackerDocument) => Promise<Change<T>>,
    opts: { anyColumns?: boolean } = {},
  ): Promise<T> {
    return this.using(async (handle) => {
      for (let attempt = 1; ; attempt++) {
        const { bytes, stamp } = await this.read(handle);
        const book = await Workbook.open(bytes);
        await checkKeepable(book);
        if (!opts.anyColumns) this.requireColumns(book);
        const { value, changed } = await change(book, book.document());
        if (!changed) return value;
        const saved = await book.save();
        try {
          this.seen = await writeContent(handle, saved, stamp);
        } catch (e) {
          if (e instanceof StaleFile && attempt < ATTEMPTS) continue;
          throw e;
        }
        this.cache = undefined;
        return value;
      }
    });
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.write(async (book, doc) => {
      const {
        doc: after,
        ref,
        fields: filled,
      } = ops.insertRow(doc, fields, this.today());
      const { schema } = ops.parseDocument(doc);
      const header = doc.tables.main[0] ?? [];
      await moveRows(book, { kind: "insert", last: lastJobRow(book) });
      const dates = ops.DATE_COLUMNS.map((c) => schema.columns[c]);
      rowToCells(filled, schema.columns, header.length).forEach((v, col) => {
        if (v !== "") writeCell(book, 2, col, v, dates.includes(col));
      });
      const rowNumber = await sortRows(book, orderOf(after), ref.rowNumber);
      return { value: { ...ref, rowNumber }, changed: true };
    });
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.write(async (book, doc) => {
      const {
        doc: after,
        result,
        edits,
      } = ops.setStatus(doc, ref, label, expected, this.today());
      if (!result.transition.changed) return { value: result, changed: false };
      await applyEdits(book, doc, edits);
      const rowNumber = await sortRows(
        book,
        orderOf(after),
        result.ref.rowNumber,
      );
      return {
        value: { ...result, ref: { ...result.ref, rowNumber } },
        changed: true,
      };
    });
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.write(async (book, doc) => {
      const {
        doc: after,
        edits,
        ref: next,
      } = rowOps.updateCells(doc, ref, changes, expected);
      if (edits.length === 0) return { value: ref, changed: false };
      await applyEdits(book, doc, edits);
      let { rowNumber } = next;
      if (rowOps.resortsRows(changes)) {
        const edited = { ...after };
        delete edited.typed;
        rowNumber = await sortRows(book, orderOf(edited), rowNumber);
      }
      return { value: { ...next, rowNumber }, changed: true };
    });
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.write(async (book, doc) => {
      const {
        doc: after,
        edits,
        ref: row,
      } = rowOps.undoStatus(doc, ref, undo, updatedOn, expected);
      await applyEdits(book, doc, edits);
      const rowNumber = await sortRows(book, orderOf(after), row.rowNumber);
      return { value: { ...row, rowNumber }, changed: true };
    });
  }

  ensureSchema(): Promise<void> {
    return this.write(
      async (book, doc) => {
        const next = ops.ensureSchema(doc);
        const header = book.sheet(book.main);
        const before = doc.tables.main[0] ?? [];
        const after = next.tables.main[0] ?? [];
        let changed = false;
        after.forEach((name, col) => {
          if (String(name) === String(before[col] ?? "")) return;
          header.write(1, col, name);
          changed = true;
        });
        changed = (await seedSideTabs(book, doc)) || changed;
        return { value: undefined, changed };
      },
      { anyColumns: true },
    );
  }

  ensureFormatting(): Promise<void> {
    return this.write(async (book, doc) => {
      ops.ensureFormatting(doc); // SchemaInvalid without a Status column
      const seeded = await seedSideTabs(book, doc);
      const changed = format(book, book.document()) || seeded;
      return { value: undefined, changed };
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.write(async (book, doc) => {
      await this.writeSide(book, doc, ops.setStatusMode(doc, mode), "settings");
      const statusCol = ops.parseDocument(doc).schema.columns.Status;
      if (statusCol !== undefined)
        statusDropdown(book, statusCol, mode === "single" ? "add" : "remove");
      return { value: undefined, changed: true };
    });
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.write(async (book, doc) => {
      await this.writeSide(book, doc, ops.addLabels(doc, defs), "statuses");
      return { value: undefined, changed: true };
    });
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.write(async (book, doc) => {
      const next = ops.setSetting(doc, key, value);
      const changed =
        JSON.stringify(next.tables.settings) !==
        JSON.stringify(doc.tables.settings);
      await this.writeSide(book, doc, next, "settings");
      return { value: undefined, changed };
    });
  }

  /** Writes the changed cells of a side tab, creating the tab when it is missing. */
  private async writeSide(
    book: Workbook,
    doc: ops.TrackerDocument,
    next: ops.TrackerDocument,
    tab: "statuses" | "settings",
  ): Promise<void> {
    const title = tab === "statuses" ? STATUSES_TITLE : SETTINGS_TITLE;
    const found = book.side(title) ?? (await book.addSheet(title));
    writeTable(book.sheet(found), next.tables[tab], doc.tables[tab]);
  }
}
