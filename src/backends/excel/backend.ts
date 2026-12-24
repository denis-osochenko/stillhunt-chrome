/**
 * The tracker in one local `.xlsx` (excel HLD §5): every method reads the file,
 * and a save replaces it whole. Nothing is held between calls.
 */
import { todayLocal } from "@/tracker/dates";
import { mapHeader } from "@/tracker/columns";
import type { NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { TrackerError } from "@/errors";
import { checkCompatible } from "@/xlsx/compat";
import { XlsxError } from "@/xlsx/errors";
import { openWorkbook } from "@/xlsx/workbook";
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
import {
  BUSY,
  fileProblem,
  holds,
  UNCHANGEABLE,
  UNREADABLE,
  type FileSource,
} from "./file";
import { removeOurDropdown } from "./formatting";
import { readDocument, SIDE_TITLES, takenTabName, type Opened } from "./tables";
import {
  categoryDropdown,
  format,
  needsFormatting,
  statusDropdown,
  writeRows,
  writeSchema,
  writeSideTab,
} from "./writes";

/** A file that cannot be a tracker, and why. */
export class Refused extends Error {
  constructor(
    readonly why: XlsxError["kind"] | { holds: string },
    readonly file: string,
  ) {
    super(`Refused ${file}`);
  }
}

/** The bytes as a tracker's document; `Refused` when a save could not keep them. */
export async function openDocument(
  bytes: Uint8Array,
  name: string,
): Promise<Opened> {
  try {
    const opened = readDocument(await openWorkbook(bytes));
    const what =
      takenTabName(opened) ??
      (await checkCompatible(opened.wb, opened.main.name, opened.jobEnd));
    if (what !== null) throw new Refused({ holds: what }, name);
    return opened;
  } catch (e) {
    if (e instanceof Refused) throw e;
    // Anything the parser stumbles on means the file cannot be read.
    throw new Refused(e instanceof XlsxError ? e.kind : "corrupt", name);
  }
}

const parsed = (opened: Opened) => ops.parseDocument(opened.doc);

/** The document sorted as it would be saved; returns whether rows moved. */
function sortRows(opened: Opened): boolean {
  const { order } = ops.sortDocument(opened.doc);
  if (order === null) return false;
  writeRows(opened, { edits: [], order });
  return true;
}

/** The row's number after the sort, found by its key. */
function finalRef(doc: ops.TrackerDocument, ref: RowRef): RowRef {
  const row = ops.parseDocument(doc).rows.find((r) => r.ref.key === ref.key);
  return row ? row.ref : ref;
}

/** Errors of the row operations in the words of a file. */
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

const ATTEMPTS = 3;

export class XlsxBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly formatOnLoad: boolean;

  constructor(
    private readonly file: FileSource,
    /** `formatOnLoad: false`: a load only sorts. */
    opts?: { today?: () => LocalDate; formatOnLoad?: boolean },
  ) {
    this.today = opts?.today ?? (() => todayLocal(new Date()));
    this.formatOnLoad = opts?.formatOnLoad ?? true;
  }

  probe(): Promise<string> {
    return this.file.probe();
  }

  /**
   * Reads the file, lets `change` edit the workbook and replaces the file when
   * it did. A file changed meanwhile is read and edited again.
   */
  private async edit<T>(
    change: (opened: Opened) => T,
  ): Promise<{ result: T; stamp: string; opened: Opened }> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const { handle, bytes, stamp } = await this.file.read();
      let opened: Opened;
      try {
        opened = await openDocument(bytes, this.file.name);
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        throw fileProblem(
          this.file.name,
          typeof e.why === "string" ? UNREADABLE : holds(e.why.holds),
        );
      }
      let result: T;
      try {
        result = change(opened);
      } catch (e) {
        if (e instanceof XlsxError)
          throw fileProblem(this.file.name, UNREADABLE);
        throw inFileWords(e);
      }
      // No change, no write.
      if (!opened.wb.changed()) return { result, stamp, opened };
      const saved = await opened.wb.save().catch(() => {
        throw fileProblem(this.file.name, UNCHANGEABLE);
      });
      const written = await this.file.replace(handle, saved, stamp);
      if (written !== false) return { result, stamp: written, opened };
    }
    throw fileProblem(this.file.name, BUSY);
  }

  async load(): Promise<LoadResult> {
    const { result, stamp } = await this.edit((opened) => {
      parsed(opened); // SchemaInvalid before anything is written
      let tidied = false;
      if (this.formatOnLoad && needsFormatting(opened)) {
        format(opened);
        tidied = opened.wb.changed();
      }
      if (sortRows(opened)) tidied = true;
      // Read again what a tidy write is about to leave in the file.
      const after = tidied ? readDocument(opened.wb) : opened;
      const { schema, rows, unknownLabels } = parsed(after);
      return {
        schema,
        rows: withTyped(after.doc, withFormulas(after.doc, rows)),
        unknownLabels,
      };
    });
    return { ...result, stamp };
  }

  async insertRow(fields: NewRow): Promise<RowRef> {
    const { result } = await this.edit((opened) => {
      const { doc, ref } = ops.insertRow(opened.doc, fields, this.today());
      const { schema } = parsed(opened);
      const dates = ops.DATE_COLUMNS.map((c) => schema.columns[c]);
      const edits = (doc.tables.main[1] ?? []).flatMap((cell, columnIndex) =>
        cell === "" || cell === null
          ? []
          : [
              {
                rowIndex: 1,
                columnIndex,
                value: String(cell),
                isDate: dates.includes(columnIndex),
              },
            ],
      );
      const sorted = ops.sortDocument(doc);
      writeRows(opened, { edits, inserted: true, order: sorted.order });
      return finalRef(sorted.doc, ref);
    });
    return result;
  }

  async setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    const { result } = await this.edit((opened) => {
      const change = ops.setStatus(
        opened.doc,
        ref,
        label,
        expected,
        this.today(),
      );
      if (!change.result.transition.changed) return change.result;
      const sorted = ops.sortDocument(change.doc);
      writeRows(opened, { edits: change.edits, order: sorted.order });
      return { ...change.result, ref: finalRef(sorted.doc, change.result.ref) };
    });
    return result;
  }

  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    const { result } = await this.edit((opened) => {
      const change = rowOps.updateCells(opened.doc, ref, changes, expected);
      if (change.edits.length === 0) return ref;
      const sorted = rowOps.resortsRows(changes)
        ? ops.sortDocument(change.doc)
        : { doc: change.doc, order: null };
      writeRows(opened, { edits: change.edits, order: sorted.order });
      return sorted.order ? finalRef(sorted.doc, change.ref) : change.ref;
    });
    return result;
  }

  async undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    const { result } = await this.edit((opened) => {
      const change = rowOps.undoStatus(
        opened.doc,
        ref,
        undo,
        updatedOn,
        expected,
      );
      const sorted = ops.sortDocument(change.doc);
      writeRows(opened, { edits: change.edits, order: sorted.order });
      return finalRef(sorted.doc, change.ref);
    });
    return result;
  }

  async ensureSchema(): Promise<void> {
    await this.edit((opened) => {
      writeSchema(opened, ops.ensureSchema(opened.doc));
    });
  }

  async ensureFormatting(): Promise<void> {
    await this.edit(format);
  }

  async setStatusMode(mode: StatusMode): Promise<void> {
    await this.edit((opened) => {
      const next = ops.setStatusMode(opened.doc, mode);
      writeSideTab(opened, "settings", next.tables.settings);
      const status = mapHeader(opened.doc.tables.main[0] ?? []).columns.Status;
      if (status === undefined) return;
      if (mode === "single") statusDropdown(opened, status, mode);
      else
        removeOurDropdown(
          opened.wb.worksheet(opened.main),
          status,
          opened.tabs.statuses?.name ?? SIDE_TITLES.statuses,
        );
    });
  }

  async addLabels(defs: LabelDef[]): Promise<void> {
    await this.edit((opened) => {
      const had = opened.tabs.statuses !== undefined;
      const next = ops.addLabels(opened.doc, defs);
      writeSideTab(opened, "statuses", next.tables.statuses);
      if (!had) categoryDropdown(opened, true);
    });
  }

  async setSetting(key: SettingKey, value: string): Promise<void> {
    await this.edit((opened) => {
      const next = ops.setSetting(opened.doc, key, value);
      writeSideTab(opened, "settings", next.tables.settings);
    });
  }
}
