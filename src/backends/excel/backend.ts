/** The tracker in an Excel file (Excel storage HLD §3). Every method reads the file; a change replaces it whole. */
import { todayLocal } from "@/tracker/dates";
import type { NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import { isTwinKey } from "@/tracker/twins";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { TrackerError } from "@/errors";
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
import type { TrackerFile } from "./file";
import { Workbook } from "./workbook";
import { fileError } from "./xlsx/problem";

/** How often a change is made again because the file changed under it. */
const TRIES = 3;

const FORMULA = "This cell holds a formula in the file.";
const TYPED = "This cell holds a number or a date in the file. Edit it there.";

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Never write, not even to tidy the file. */
  readOnly?: boolean;
  /** Bring tabs, colours and dropdowns up to date from load() (default true); it always sorts. */
  formatOnLoad?: boolean;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  /** The last file read, kept while it is as it was read. */
  private last: { bytes: Uint8Array; workbook: Workbook } | undefined;
  /** What the keys of jobs that share their name became with our own changes: a second change made meanwhile still finds its job. */
  private readonly became = new Map<string, string>();

  constructor(
    private readonly file: TrackerFile,
    private readonly opts: ExcelBackendOptions = {},
  ) {
    this.today = opts.today ?? (() => todayLocal(new Date()));
  }

  private async open(bytes: Uint8Array): Promise<Workbook> {
    if (this.last && sameBytes(this.last.bytes, bytes))
      return this.last.workbook;
    this.last = undefined;
    const workbook = await Workbook.open(bytes);
    this.last = { bytes, workbook };
    return workbook;
  }

  /** Reads the file, makes the change, and writes the file when anything differs from what was read. */
  private async change<T>(
    make: (w: Workbook) => T,
  ): Promise<{ made: T; workbook: Workbook; stamp: string | undefined }> {
    await this.file.checkAccess();
    for (let i = 0; i < TRIES; i++) {
      const { bytes, stamp } = await this.file.read();
      const workbook = await this.open(bytes);
      try {
        const made = make(workbook);
        if (!workbook.edited) return { made, workbook, stamp };
        if (await this.file.replace(await workbook.bytes(), stamp))
          return { made, workbook, stamp: await this.file.stamp() };
      } finally {
        // What was changed here is no longer what the file holds, or never got into it.
        if (workbook.edited) this.last = undefined;
      }
    }
    throw fileError("FileBusy");
  }

  async load(): Promise<LoadResult> {
    let workbook: Workbook;
    let stamp: string | undefined;
    if (this.opts.readOnly === true) {
      const content = await this.file.read();
      stamp = content.stamp;
      workbook = await this.open(content.bytes);
    } else
      ({ workbook, stamp } = await this.change((w) =>
        this.opts.formatOnLoad === false ? w.sort() : w.tidy(),
      ));
    const { doc } = workbook;
    const { schema, rows, unknownLabels } = ops.parseDocument(doc);
    return {
      schema,
      rows: withTyped(doc, withFormulas(doc, rows)),
      unknownLabels,
      ...(stamp !== undefined ? { stamp } : {}),
    };
  }

  /** `ref` with the row its job is in now. */
  private now({ workbook }: { workbook: Workbook }, ref: RowRef): RowRef {
    const { rows } = ops.parseDocument(workbook.doc);
    return rows.find((r) => r.ref.key === ref.key)?.ref ?? ref;
  }

  /** `ref` with the key its job has after our own changes. */
  private latest(w: Workbook, ref: RowRef): RowRef {
    if (!isTwinKey(ref.key)) return ref;
    const keys = new Set(ops.parseDocument(w.doc).rows.map((r) => r.ref.key));
    let key: string | undefined = ref.key;
    while (key !== undefined && !keys.has(key)) key = this.became.get(key);
    return key === undefined ? ref : { ...ref, key };
  }

  /** Changes one job, sorts if asked, and tells where the job is now. */
  private async changeJob<T extends { ref: RowRef }>(
    ref: RowRef,
    make: (w: Workbook, at: RowRef) => { made: T; sort: boolean },
  ): Promise<{ made: T; ref: RowRef }> {
    const saved = await this.change((w) => {
      const at = this.latest(w, ref);
      const { made, sort } = make(w, at);
      // The key can be another one now, and the row number is right only until the sort.
      const { rowNumber } = made.ref;
      const row = ops
        .parseDocument(w.doc)
        .rows.find((r) => r.ref.rowNumber === rowNumber);
      if (sort) w.sort();
      return { made, was: at.key, ref: row?.ref ?? made.ref };
    });
    const { made, was, ref: now } = saved.made;
    if (isTwinKey(was) && was !== now.key) {
      this.became.set(was, now.key);
      this.became.delete(now.key); // never a circle: an Undo brings an old key back
    }
    return { made, ref: this.now(saved, now) };
  }

  async insertRow(fields: NewRow): Promise<RowRef> {
    const saved = await this.change((w) => {
      const { doc, ref } = ops.insertRow(w.doc, fields, this.today());
      w.addJob(doc);
      return ref;
    });
    return this.now(saved, saved.made);
  }

  async setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    const saved = await this.changeJob(ref, (w, at) => {
      const { result, edits } = ops.setStatus(
        w.doc,
        at,
        label,
        expected,
        this.today(),
      );
      w.writeCells(withoutFormulas(w, edits));
      return { made: result, sort: result.transition.changed };
    });
    return { ...saved.made, ref: saved.ref };
  }

  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    const saved = await this.changeJob(ref, (w, at) => {
      try {
        const next = rowOps.updateCells(w.doc, at, changes, expected);
        w.writeCells(next.edits);
        return { made: next, sort: rowOps.resortsRows(changes) };
      } catch (e) {
        throw inFile(e);
      }
    });
    return saved.ref;
  }

  async undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    const saved = await this.changeJob(ref, (w, at) => {
      const next = rowOps.undoStatus(w.doc, at, undo, updatedOn, expected);
      w.writeCells(withoutFormulas(w, next.edits));
      return { made: next, sort: true };
    });
    return saved.ref;
  }

  async ensureSchema(): Promise<void> {
    await this.change((w) => w.writeTables(ops.ensureSchema(w.doc)));
  }

  async ensureFormatting(): Promise<void> {
    await this.change((w) => {
      ops.ensureFormatting(w.doc); // SchemaInvalid without a Status column
      w.tidy(true);
    });
  }

  async setStatusMode(mode: StatusMode): Promise<void> {
    await this.change((w) => {
      w.writeTables(ops.setStatusMode(w.doc, mode));
      w.statusDropdown(mode === "single");
    });
  }

  async addLabels(defs: LabelDef[]): Promise<void> {
    await this.change((w) => w.writeTables(ops.addLabels(w.doc, defs)));
  }

  async setSetting(key: SettingKey, value: string): Promise<void> {
    await this.change((w) => w.writeTables(ops.setSetting(w.doc, key, value)));
  }
}

/** The edits of a status change. A Status that is a formula is refused; a date that is one is left to its formula. */
function withoutFormulas(w: Workbook, edits: ops.CellEdit[]): ops.CellEdit[] {
  return edits.filter((e) => {
    if (!w.doc.formulas?.has(`${e.rowIndex}:${e.columnIndex}`)) return true;
    if (!e.isDate) throw new TrackerError("FormulaCell", FORMULA);
    return false;
  });
}

/** The refusals the shared operations word for a sheet. */
function inFile(e: unknown): unknown {
  if (!(e instanceof TrackerError)) return e;
  if (e.code === "FormulaCell") return new TrackerError(e.code, FORMULA);
  if (e.code === "TypedCell") return new TrackerError(e.code, TYPED);
  return e;
}
