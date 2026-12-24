/** Excel HLD §4: a tracker in an .xlsx on the user's computer. Every call reads the file; a write replaces it whole. */
import { TrackerError } from "@/errors";
import { todayLocal } from "@/tracker/dates";
import { rowToCells, type NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import { sortOrder } from "@/tracker/sort";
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
import { addDropdown, hasDropdown, removeDropdown } from "./dropdowns";
import { fileBusy, type LocalFile } from "./local-file";
import {
  addMissing,
  sortRows,
  statusSource,
  tidy,
  updateFormatting,
} from "./tidy";
import { TrackerFile } from "./tracker-file";

/** How often a save starts over because another program changed the file meanwhile. */
const MAX_TRIES = 3;

/** Runs `fn` on contents that were read; an error names their version, not the one the file has by then. */
async function about<T>(stamp: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof TrackerError) e.fileStamp = stamp;
    throw e;
  }
}

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Put tabs, colours and dropdowns right on every read and save (default true); the rows are always sorted. */
  tidy?: boolean;
}

export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly tidies: boolean;

  constructor(
    /** Fetches the file's handle; throws FileNotHere when this computer has none. */
    private readonly file: () => Promise<LocalFile>,
    opts: ExcelBackendOptions = {},
  ) {
    this.today = opts.today ?? (() => todayLocal(new Date()));
    this.tidies = opts.tidy ?? true;
  }

  /**
   * Reads the file, runs `fn` on it and saves the result when something
   * changed. When another program changed the file in between, starts over from
   * its new content, so that change is checked and kept.
   */
  private async change<T>(
    fn: (file: TrackerFile) => Promise<T>,
  ): Promise<{ result: T; file: TrackerFile; stamp: string }> {
    const disk = await this.file();
    for (let n = 0; n < MAX_TRIES; n++) {
      const { bytes, stamp } = await disk.read();
      const { file, result } = await about(stamp, async () => {
        const read = await TrackerFile.read(bytes);
        return { file: read, result: await fn(read) };
      });
      if (!file.dirty) return { result, file, stamp };
      const saved = await disk.write(await file.save(), stamp);
      if (saved !== null) return { result, file, stamp: saved };
    }
    throw fileBusy();
  }

  /** A change followed by everything a read puts right, in one save. */
  private async write<T>(fn: (file: TrackerFile) => Promise<T>): Promise<T> {
    const { result } = await this.change(async (file) => {
      const value = await fn(file);
      await file.refresh();
      if (this.tidies) await tidy(file);
      return value;
    });
    return result;
  }

  async load(): Promise<LoadResult> {
    const { file, stamp } = await this.change((f) =>
      this.tidies ? tidy(f) : sortRows(f),
    );
    const { doc } = file;
    const { schema, rows, unknownLabels } = ops.parseDocument(doc);
    return {
      schema,
      rows: withTyped(doc, withFormulas(doc, rows)),
      unknownLabels,
      fileStamp: stamp,
    };
  }

  async stamp(): Promise<string> {
    return (await this.file()).stamp();
  }

  /** The row's ref where the file has it now (rows are found by key). */
  private placed(file: TrackerFile, ref: RowRef): RowRef {
    const row = ops
      .parseDocument(file.doc)
      .rows.find((r) => r.ref.key === ref.key);
    return row?.ref ?? ref;
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.write(async (file) => {
      const {
        doc: after,
        ref,
        fields: filled,
      } = ops.insertRow(file.doc, fields, this.today());
      const { schema } = ops.parseDocument(file.doc);
      const width = (file.doc.tables.main[0] ?? []).length;
      const order = sortOrder(
        after.tables.main,
        schema.columns,
        schema.labels,
        schema.categories,
      );
      await file.arrange(order, rowToCells(filled, schema.columns, width));
      await file.refresh();
      return this.placed(file, ref);
    });
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.write(async (file) => {
      const { result, edits } = ops.setStatus(
        file.doc,
        ref,
        label,
        expected,
        this.today(),
      );
      return {
        ...result,
        ref: await this.applyEdits(file, edits, result.ref, true),
      };
    });
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.write(async (file) => {
      const { edits, ref: next } = rowOps.updateCells(
        file.doc,
        ref,
        changes,
        expected,
        "file",
      );
      return this.applyEdits(file, edits, next, rowOps.resortsRows(changes));
    });
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.write(async (file) => {
      const { edits, ref: row } = rowOps.undoStatus(
        file.doc,
        ref,
        undo,
        updatedOn,
        expected,
      );
      return this.applyEdits(file, edits, row, true);
    });
  }

  private async applyEdits(
    file: TrackerFile,
    edits: ops.CellEdit[],
    ref: RowRef,
    sort: boolean,
  ): Promise<RowRef> {
    if (edits.length === 0) return ref;
    file.writeCells(edits);
    await file.refresh();
    // The key it has now: that of a row with a twin changes with its content.
    const edited = ops
      .parseDocument(file.doc)
      .rows.find((r) => r.ref.rowNumber === ref.rowNumber);
    if (sort) await sortRows(file);
    return this.placed(file, edited?.ref ?? ref);
  }

  ensureSchema(): Promise<void> {
    return this.write((file) => addMissing(file, { columns: true }));
  }

  async ensureFormatting(): Promise<void> {
    await this.change(async (file) => {
      ops.ensureFormatting(file.doc); // SchemaInvalid without a Status column
      await addMissing(file, { columns: false });
      await updateFormatting(file, ops.parseDocument(file.doc).schema);
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.write(async (file) => {
      const next = ops.setStatusMode(file.doc, mode);
      await file.writeSide("settings", next.tables.settings);
      const column = ops.parseDocument(file.doc).schema.columns.Status;
      if (column === undefined) return;
      const { main } = file;
      if (mode === "history") {
        if (removeDropdown(main, column, file.sideName("statuses")))
          file.book.touch(main.part);
      } else if (!hasDropdown(main, column)) {
        addDropdown(main, column, await statusSource(file));
        file.book.touch(main.part);
      }
    });
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.write((file) =>
      file.writeSide("statuses", ops.addLabels(file.doc, defs).tables.statuses),
    );
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.write((file) =>
      file.writeSide(
        "settings",
        ops.setSetting(file.doc, key, value).tables.settings,
      ),
    );
  }
}
