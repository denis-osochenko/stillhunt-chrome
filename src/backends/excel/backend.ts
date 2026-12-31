/** A tracker in an Excel file: every method is a shared table operation run through `change` (excel LLD §5). */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { todayLocal } from "@/tracker/dates";
import { mapHeader } from "@/tracker/columns";
import {
  REMOVED_DATA_MAX,
  missingDetail,
  parseDetails,
  type DetailAttempt,
  type DetailChange,
  type DetailResult,
} from "@/tracker/details";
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
import { changeDetail } from "../ops/details-ops";
import { withFormulas, withTyped } from "../ops/formula-cells";
import * as rowOps from "../ops/row-ops";
import { finalRowNumber, orderOf } from "../ops/sorting";
import * as ops from "../ops/table-ops";
import { SIDE_TABS } from "../ops/tabs";
import type {
  CellChanges,
  CellValues,
  DetailOptions,
  LoadResult,
  StatusResult,
  TrackerBackend,
  TrackerPreview,
} from "../types";
import { Book, type Plan } from "./book";
import { checkContent } from "./content-check";
import { inspectBook } from "./inspect";
import { OoxmlError } from "./ooxml/error";
import { fileProblem } from "./problem";
import { tidy } from "./tidy";
import { TwinKeys } from "./twins";
import { RETRY_MS, type Sleep, type TrackerFile } from "./tracker-file";

const ATTEMPTS = 3;

/** `op` on the document as read: what to write, the document after it, and the answer. */
interface Change<T> {
  plan?: Plan;
  /** The document with the change; its order is the one the file gets. */
  after: ops.TrackerDocument;
  /** The row written, by the key it was found with and its number before the sort. */
  edited?: RowRef;
  /** Runs right before the file is replaced, and is waited for. */
  send?: ((book: Book) => Promise<void>) | undefined;
  /** `place` gives a row's number after the sort. */
  result: (place: (ref: RowRef) => RowRef) => T;
}

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  now?: () => Date;
  sleep: Sleep;
}

/** The messages of a cell the user must edit in the file itself; the shared ones speak of the sheet. */
const OWN_MESSAGE: Partial<Record<string, string>> = {
  FormulaCell: "This cell holds a formula in the file.",
  TypedCell: "This cell holds a number or a date in the file. Edit it there.",
};

function ownMessage(e: unknown): unknown {
  const message = e instanceof TrackerError ? OWN_MESSAGE[e.code] : undefined;
  return message === undefined
    ? e
    : new TrackerError((e as TrackerError).code, message);
}

/** The side tables of `next`; a tab that is still blank is not made. */
function sidesOf({ tables }: ops.TrackerDocument): NonNullable<Plan["sides"]> {
  const sides: NonNullable<Plan["sides"]> = {};
  for (const tab of SIDE_TABS)
    if (!ops.isBlankTable(tables[tab])) sides[tab] = tables[tab];
  return sides;
}

/** any-status HLD §3.1, §3.3: Statuses is in the job's save only when a status was added or emptied. */
function statusesOf(
  { tables }: ops.TrackerDocument,
  changed: boolean,
): Pick<Plan, "sides"> {
  return changed ? { sides: { statuses: tables.statuses } } : {};
}

function isTracker(doc: ops.TrackerDocument): boolean {
  const { columns } = mapHeader(doc.tables.main[0] ?? []);
  return columns.Company !== undefined && columns.Title !== undefined;
}

/** The order the file gets; none for a table that is no tracker, which is not sorted either. */
const orderIn = (doc: ops.TrackerDocument): number[] | null =>
  isTracker(doc) ? orderOf(doc) : null;

/** What the worker keeps for Undo also holds the whole row, unless it is too large. */
interface ChangeOptions {
  /** The error for content that only this change cannot keep. */
  refused?: (e: OoxmlError) => TrackerError;
  /** The file need not be a tracker: the change makes it one. */
  anyFile?: boolean;
}

function withLine(
  attempt: DetailAttempt,
  data: string | undefined,
): DetailAttempt {
  const { removed } = attempt;
  return removed && data !== undefined && data.length <= REMOVED_DATA_MAX
    ? { ...attempt, removed: { ...removed, data } }
    : attempt;
}

const contentProblem = (name: string, e: OoxmlError): TrackerError =>
  fileProblem(name, e.kind, e.kind === "unsupported" ? e.what : undefined);

/** The file as such is fine: only this change would harm it, so nothing waits for the file. */
function refusedLine(change: DetailChange, e: OoxmlError): TrackerError {
  const name = `“${change.name}”`;
  const why =
    e.kind === "unsupported"
      ? `the file contains ${e.what ?? "something"}, which ${PRODUCT_NAME} can't keep safely`
      : "a part of the file can't be read";
  return new TrackerError(
    "SchemaInvalid",
    change.kind === "remove"
      ? `Can't remove ${name}: ${why}. Delete the row in Excel.`
      : change.kind === "restore"
        ? `Can't put ${name} back: ${why}.`
        : `Can't change ${name}: ${why}. Change it in Excel.`,
  );
}

export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly now: () => Date;
  private readonly twins = new TwinKeys();

  constructor(
    private readonly open: () => Promise<TrackerFile>,
    private readonly opts: ExcelBackendOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.today = opts.today ?? (() => todayLocal(this.now()));
  }

  // ---- the file ----

  /** The file as a checked book. One more try when the bytes make no sense: a program may be writing them. */
  private async read(file: TrackerFile, mode: "read" | "readwrite") {
    for (let again = true; ; again = false) {
      const { bytes, stamp, name } = await file.read(mode);
      try {
        const book = await Book.open(bytes, this.now());
        checkContent(book);
        return { book, stamp };
      } catch (e) {
        if (!(e instanceof OoxmlError)) throw e;
        if (e.kind !== "unreadable" || !again) throw contentProblem(name, e);
        await this.opts.sleep(RETRY_MS);
      }
    }
  }

  /** `doc` with keys for its twin rows. */
  private keyed(
    doc: ops.TrackerDocument,
    edited?: RowRef,
  ): ops.TrackerDocument {
    return isTracker(doc) ? this.twins.read(doc, edited) : doc;
  }

  /** Reads, applies `op`, tidies and saves; starts again when another program was faster. */
  private async change<T>(
    op: (doc: ops.TrackerDocument) => Change<T>,
    { refused, anyFile = false }: ChangeOptions = {},
  ): Promise<{ result: T; doc: ops.TrackerDocument }> {
    const file = await this.open();
    for (let i = 0; i < ATTEMPTS; i++) {
      const { book, stamp } = await this.read(file, "readwrite");
      if (!anyFile && !isTracker(book.doc))
        throw fileProblem(file.name, "notTracker");
      const { plan, after, edited, send, result } = op(this.keyed(book.doc));
      const bytes = await this.written(book, plan, after).catch(
        (e: unknown) => {
          if (!(e instanceof OoxmlError)) throw e;
          throw refused?.(e) ?? contentProblem(file.name, e);
        },
      );
      if (bytes !== null) await send?.(book);
      if (bytes === null || (await file.replace(bytes, stamp))) {
        const order = orderIn(after);
        const place = (ref: RowRef): RowRef => ({
          ...ref,
          rowNumber: finalRowNumber(ref.rowNumber, order),
        });
        const saved = this.keyed(book.doc, edited && place(edited));
        return {
          doc: saved,
          result: result((ref) => {
            const at = place(ref);
            return { ...at, key: saved.keys?.get(at.rowNumber) ?? at.key };
          }),
        };
      }
    }
    throw fileProblem(file.name, "locked");
  }

  /** The file with the plan in it, tidied; null when nothing changed. */
  private async written(
    book: Book,
    plan: Plan | undefined,
    after: ops.TrackerDocument,
  ): Promise<Uint8Array | null> {
    if (plan) this.write(book, plan, after);
    tidy(book);
    return book.changed ? book.bytes() : null;
  }

  private write(book: Book, plan: Plan, after: ops.TrackerDocument): void {
    book.apply(plan);
    if (plan.newRow === undefined) return;
    // The operation puts the job on top, the file gets it last: one move takes it to its place.
    const count = book.lastRow - 1;
    const order = orderIn(after) ?? Array.from({ length: count }, (_, i) => i);
    book.move(order.map((i) => (i === 0 ? count - 1 : i - 1)));
  }

  async inspect(): Promise<TrackerPreview> {
    return inspectBook((await this.read(await this.open(), "read")).book);
  }

  // ---- the operations ----

  async load(): Promise<LoadResult> {
    const { doc } = await this.change((doc) => ({
      after: doc,
      result: () => undefined,
    }));
    const { schema, rows, unknownLabels } = ops.parseDocument(doc);
    return {
      schema,
      rows: withTyped(doc, withFormulas(doc, rows)),
      unknownLabels,
      details: parseDetails(doc.tables.details),
    };
  }

  async changeDetail(
    change: DetailChange,
    { tried, sending }: DetailOptions = {},
  ): Promise<DetailResult> {
    const { result } = await this.change<DetailResult>(
      (doc) => {
        try {
          const { edit, details, attempt } = changeDetail(
            doc.tables.details,
            change,
            tried,
          );
          return {
            plan: { details: edit },
            after: doc,
            send:
              attempt &&
              sending &&
              ((book) => sending(withLine(attempt, book.removedLine))),
            result: (): DetailResult => ({ details }),
          };
        } catch (e) {
          if (e instanceof TrackerError && e.code === "RowNotFound")
            throw new TrackerError(e.code, missingDetail(change.name, "file"));
          throw e;
        }
      },
      { refused: (e) => refusedLine(change, e) },
    );
    return result;
  }

  async insertRow(fields: NewRow, newUnder?: string): Promise<RowRef> {
    const { result } = await this.change((doc) => {
      const {
        doc: after,
        ref,
        fields: filled,
        added,
      } = ops.insertRow(doc, fields, this.today(), newUnder);
      const { schema } = ops.parseDocument(doc);
      const width = (doc.tables.main[0] ?? []).length;
      return {
        plan: {
          newRow: rowToCells(filled, schema.columns, width),
          ...statusesOf(after, added !== undefined),
        },
        after,
        result: (place) => place(ref),
      };
    });
    return result;
  }

  async setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
    newUnder?: string,
  ): Promise<StatusResult> {
    const { result } = await this.change((doc) => {
      const {
        doc: after,
        result: r,
        edits,
      } = ops.setStatus(doc, ref, label, expected, this.today(), newUnder);
      return {
        plan: { edits, ...statusesOf(after, r.added !== undefined) },
        after,
        edited: r.ref,
        result: (place): StatusResult => ({ ...r, ref: place(r.ref) }),
      };
    });
    return result;
  }

  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    const { result } = await this.change((doc) => {
      try {
        const {
          doc: after,
          edits,
          ref: next,
        } = rowOps.updateCells(doc, ref, changes, expected);
        return {
          plan: { edits },
          after,
          edited: { key: ref.key, rowNumber: next.rowNumber },
          result: (place) => place(next),
        };
      } catch (e) {
        throw ownMessage(e);
      }
    });
    return result;
  }

  async undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
    added?: LabelDef,
  ): Promise<RowRef> {
    const { result } = await this.change((doc) => {
      const {
        doc: after,
        edits,
        ref: row,
        emptied,
      } = rowOps.undoStatus(doc, ref, undo, updatedOn, expected, added);
      return {
        plan: { edits, ...statusesOf(after, emptied) },
        after,
        edited: row,
        result: (place) => place(row),
      };
    });
    return result;
  }

  ensureSchema(): Promise<void> {
    return this.tables((doc) => ops.ensureSchema(doc), { anyFile: true });
  }

  /** Tidying is all there is to do; the shared operation refuses a tracker without `Status`. */
  ensureFormatting(): Promise<void> {
    return this.tables((doc) => {
      ops.ensureFormatting(doc);
      return doc;
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.tables((doc) => ops.setStatusMode(doc, mode));
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.tables((doc) => ops.addLabels(doc, defs));
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.tables((doc) => ops.setSetting(doc, key, value));
  }

  /** An operation on the header and the side tables. */
  private async tables(
    op: (doc: ops.TrackerDocument) => ops.TrackerDocument,
    opts?: ChangeOptions,
  ): Promise<void> {
    await this.change((doc) => {
      const next = op(doc);
      const header: Cell[] = next.tables.main[0] ?? [];
      return {
        plan: { header, sides: sidesOf(next) },
        after: next,
        result: () => undefined,
      };
    }, opts);
  }
}
