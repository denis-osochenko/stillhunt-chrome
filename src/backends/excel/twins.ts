/** Keys that tell apart the rows of one job, which company + title cannot (excel LLD §5). */
import { jobKey } from "@/tracker/keys";
import type { RowRef, TrackerRow } from "@/tracker/types";
import { parseDocument, type TrackerDocument } from "../ops/table-ops";

interface Seen {
  /** What the row held. */
  mark: string;
  key: string;
}

/** FNV-1a 32-bit: the mark as a key short enough for a reference. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++)
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

/** The row's cells without formulas, whose values change on their own. */
function markOf(doc: TrackerDocument, rowNumber: number): string {
  const cells = (doc.tables.main[rowNumber - 1] ?? []).map((c, i) =>
    doc.formulas?.has(`${rowNumber - 1}:${i}`) ? "" : String(c ?? "").trim(),
  );
  while (cells[cells.length - 1] === "") cells.pop();
  return JSON.stringify(cells);
}

/** The keys of one job's rows; `edited` is the one of them just written. */
function keysOf(
  job: string,
  rows: TrackerRow[],
  marks: string[],
  before: Seen[],
  edited: RowRef | undefined,
): string[] {
  const left = [...before];
  const take = (match: (s: Seen) => boolean): string | undefined => {
    const i = left.findIndex(match);
    return i < 0 ? undefined : left.splice(i, 1)[0]?.key;
  };
  const keys: (string | undefined)[] = rows.map(() => undefined);
  // First the written row: its content is new, its key stays.
  const written = rows.findIndex((r) => r.ref.rowNumber === edited?.rowNumber);
  if (written >= 0 && edited && edited.key !== job) {
    keys[written] = edited.key;
    take((s) => s.key === edited.key);
  }
  marks.forEach((mark, i) => {
    keys[i] ??= take((s) => s.mark === mark);
  });

  // A key that named another row is not given out again.
  const taken = new Set([...before.map((s) => s.key), ...keys]);
  return marks.map((mark, i) => {
    const kept = keys[i];
    if (kept !== undefined) return kept;
    const base = `${job}\u0000${hash(mark)}`;
    // Equal rows are all numbered: a number never comes to mean the one left unwritten.
    let n = marks.filter((m) => m === mark).length > 1 ? 1 : 0;
    let key = n > 0 ? `${base}#${n}` : base;
    while (taken.has(key)) key = `${base}#${++n}`;
    taken.add(key);
    return key;
  });
}

export class TwinKeys {
  /** By job, its rows as last read. Lost with the worker: old keys then find no edited row. */
  private seen = new Map<string, Seen[]>();

  /** `doc` with a key for each row of a job that has several. `edited` is the row just written. */
  read(doc: TrackerDocument, edited?: RowRef): TrackerDocument {
    const jobs = new Map<string, TrackerRow[]>();
    for (const row of parseDocument(doc).rows) {
      const same = jobs.get(row.ref.key);
      if (same) same.push(row);
      else jobs.set(row.ref.key, [row]);
    }

    const seen = new Map<string, Seen[]>();
    const byRow = new Map<number, string>();
    for (const [job, rows] of jobs) {
      if (rows.length < 2) continue;
      const marks = rows.map((r) => markOf(doc, r.ref.rowNumber));
      const own = edited && jobKey(edited.key) === job ? edited : undefined;
      const keys = keysOf(job, rows, marks, this.seen.get(job) ?? [], own);
      seen.set(
        job,
        keys.map((key, i) => ({ key, mark: marks[i] as string })),
      );
      rows.forEach((r, i) => byRow.set(r.ref.rowNumber, keys[i] as string));
    }
    this.seen = seen;
    return { ...doc, keys: byRow };
  }
}
