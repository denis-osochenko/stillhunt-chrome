import { formattingVersion, headerWidth } from "@/tracker/colors";
import type { NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import { parseSettings } from "@/tracker/tabs";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import type { Workbook } from "@/backends/xlsx/workbook";
import { MemoryBackend } from "../memory";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { isBlankTable, seededSettings } from "../ops/settings-ops";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import { xlsxCodec, type ExcelCodec } from "./codec";
import { fileProblem, type TrackerFile } from "./file";

export interface ExcelBackendOptions {
  /** Writes are refused with FileNotWritable; load reads and tidies nothing. */
  readOnly?: boolean;
  today?: () => LocalDate;
  /** The OOXML codec; the product uses the xlsx engine. */
  codec?: ExcelCodec;
}

/**
 * Blank side tabs get their seed on every read (excel PRD §5). Columns are
 * added only by ensureSchema, when the file is opened.
 */
function seedBlankTabs(doc: TrackerDocument): TrackerDocument {
  const seeded = ops.withSeedTabs(doc);
  if (!isBlankTable(seeded.tables.settings)) return seeded;
  return {
    ...seeded,
    tables: { ...seeded.tables, settings: seededSettings() },
  };
}

/**
 * Google's formatOnLoad rule: our colour rules are rewritten when the stored
 * Formatting version is stale. Needs a Status column, as ensureFormatting does.
 */
async function refreshFormatting(mem: MemoryBackend): Promise<void> {
  const { schema } = ops.parseDocument(mem.doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined) return;
  const current = formattingVersion(
    schema.labels,
    statusCol,
    schema.categories,
    headerWidth(mem.doc.tables.main[0] ?? []),
  );
  if (parseSettings(mem.doc.tables.settings).formattingVersion !== current)
    await mem.ensureFormatting();
}

/**
 * The tracker over one .xlsx file (excel PRD §3, §5). Each method reads the
 * file, runs the same method on a MemoryBackend over the file's document,
 * and writes the file once, and only when the method succeeded and the
 * document changed. Calls run one at a time, in order.
 */
export class ExcelBackend implements TrackerBackend {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly codec: ExcelCodec;

  constructor(
    private readonly file: TrackerFile,
    private readonly opts: ExcelBackendOptions = {},
  ) {
    this.codec = opts.codec ?? xlsxCodec;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private memory(wb: Workbook, doc: TrackerDocument = wb.doc): MemoryBackend {
    return new MemoryBackend(doc, { today: this.opts.today });
  }

  /** Saves the document when it differs from what was read; the engine says whether it does. */
  private async save(wb: Workbook, doc: TrackerDocument): Promise<void> {
    const bytes = this.codec.writeWorkbook(wb, doc);
    if (bytes !== null) await this.file.write(bytes);
  }

  /** A write: nothing is read or written in a read-only backend. */
  private change<T>(method: (mem: MemoryBackend) => Promise<T>): Promise<T> {
    return this.serial(async () => {
      if (this.opts.readOnly === true) throw fileProblem("FileNotWritable");
      const wb = this.codec.readWorkbook(await this.file.read());
      const mem = this.memory(wb);
      const result = await method(mem);
      await this.save(wb, mem.doc);
      return result;
    });
  }

  load(): Promise<LoadResult> {
    return this.serial(async () => {
      const wb = this.codec.readWorkbook(await this.file.read());
      const mem = this.memory(wb, seedBlankTabs(wb.doc));
      if (this.opts.readOnly !== true) await refreshFormatting(mem);
      const result = await mem.load();
      if (this.opts.readOnly !== true) await this.save(wb, mem.doc);
      return result;
    });
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.change((m) => m.insertRow(fields));
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.change((m) => m.setStatus(ref, label, expected));
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.change((m) => m.updateCells(ref, changes, expected));
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.change((m) => m.undoStatus(ref, undo, updatedOn, expected));
  }

  ensureSchema(): Promise<void> {
    return this.change((m) => m.ensureSchema());
  }

  ensureFormatting(): Promise<void> {
    return this.change((m) => m.ensureFormatting());
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.change((m) => m.setStatusMode(mode));
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.change((m) => m.addLabels(defs));
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.change((m) => m.setSetting(key, value));
  }
}
