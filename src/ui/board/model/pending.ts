import { fold, rowKey } from "@/tracker/keys";
import { splitStatus } from "@/tracker/status";
import type { LocalDate, StatusMode, TrackerRow } from "@/tracker/types";
import type { PendingWrite } from "@/service/contract/snapshot";

type Mark = "saving" | "waiting";

/**
 * A write as the board overlays it. A move made in this tab also holds the chain it results in, so
 * that it gives the same status over a snapshot that already holds it and the moves before it.
 */
export type OverlayWrite = PendingWrite & { chain?: string[] };

/** board HLD §6: `saving` until the first try ends: no attempt counted and not held (an unsent try holds the entry). A written entry is still saving: the rows are not reloaded yet. */
const markOf = (p: PendingWrite): Mark =>
  p.written === true || (p.attempts === 0 && p.held !== true)
    ? "saving"
    : "waiting";

/** Header (folded) -> how to set it on a row. Anything else is an `extra` column. */
const STANDARD: Record<string, string> = {
  company: "company",
  title: "title",
  link: "link",
  status: "status",
  "added on": "addedOn",
  "updated on": "updatedOn",
  salary: "salary",
  notes: "notes",
};

function setField(row: TrackerRow, header: string, value: string): void {
  const field = STANDARD[fold(header)];
  switch (field) {
    case "company":
      row.company = value;
      row.ref = { ...row.ref, key: rowKey(row.company, row.title) };
      break;
    case "title":
      row.title = value;
      row.ref = { ...row.ref, key: rowKey(row.company, row.title) };
      break;
    case "status":
      row.status = splitStatus(value);
      break;
    case "link":
      row.link = value || undefined;
      break;
    case "addedOn":
      row.addedOn = value || undefined;
      break;
    case "updatedOn":
      row.updatedOn = value || undefined;
      break;
    case "salary":
      row.salary = value || undefined;
      break;
    case "notes":
      row.notes = value || undefined;
      break;
    default:
      row.extra = { ...row.extra, [header]: value };
  }
}

/**
 * Overlays waiting writes onto the rows (board HLD §4, §6). Pure and idempotent: applying the same list
 * twice gives the rows of applying it once. Entries run in order, each addressed by the key the row has at
 * that point; unknown keys are ignored. Rows touched by a setStatus or an insertRow go to the top, the latest entry first (also when an insert is skipped as already present, which keeps the entry's mark), so the order is a fixpoint too. In History mode a run of setStatus entries on one key (other keys' entries may sit between) is skipped when the chain already ends with its labels (the snapshot already holds the write). `marks` is keyed by the resulting row key.
 */
export function applyPending(
  rows: TrackerRow[],
  pending: OverlayWrite[],
  mode: StatusMode,
  today: LocalDate,
): { rows: TrackerRow[]; marks: Map<string, Mark> } {
  if (pending.length === 0) return { rows, marks: new Map() };
  const work: Item[] = rows.map((row) => ({
    row,
    mark: null,
    top: -1,
  }));
  const find = (key: string) => work.findIndex((w) => w.row.ref.key === key);

  const consumed = new Set<number>();
  for (let n = 0; n < pending.length; n++) {
    const p = pending[n];
    if (!p || consumed.has(n)) continue;
    const mark = markOf(p);
    if (p.type === "insertRow") {
      const at = find(p.key);
      if (at >= 0) {
        const have = work[at];
        if (have) {
          have.top = n;
          have.mark = pickMark(have.mark, mark);
        }
        continue;
      }
      const f = p.fields;
      const row: TrackerRow = {
        ref: { key: p.key, rowNumber: 0 },
        company: f.company,
        title: f.title,
        status: splitStatus(f.status ?? ""),
        extra: {},
      };
      if (f.link) row.link = f.link;
      if (f.addedOn) row.addedOn = f.addedOn;
      if (f.updatedOn) row.updatedOn = f.updatedOn;
      if (f.salary) row.salary = f.salary;
      if (f.notes) row.notes = f.notes;
      work.push({ row, mark, top: n });
      continue;
    }
    const cur = work[find(p.key)];
    if (!cur) continue;
    const row: TrackerRow = { ...cur.row };
    if (p.type === "setStatus") {
      // The run: setStatus entries on this key, entries on other keys in between do not break it.
      const run: Array<OverlayWrite & { type: "setStatus" }> = [];
      let last = n;
      for (let m = n; m < pending.length; m++) {
        const q = pending[m];
        if (!q || q.key !== p.key) continue;
        if (q.type !== "setStatus") break;
        run.push(q);
        consumed.add(m);
        last = m;
      }
      let merged = cur.mark;
      for (const q of run) merged = pickMark(merged, markOf(q));
      if (mode === "single") {
        row.status = [run[run.length - 1]?.label ?? p.label];
      } else {
        row.status =
          run[run.length - 1]?.chain ??
          appendRun(
            row.status,
            run.map((q) => q.label),
          );
      }
      row.updatedOn = today;
      cur.row = row;
      cur.mark = merged;
      cur.top = last;
      continue;
    }
    if (p.type === "undoStatus") {
      row.status = [...p.previous];
      row.updatedOn = p.updatedOn || undefined;
    } else {
      for (const [h, v] of Object.entries(p.changes)) setField(row, h, v);
    }
    cur.row = row;
    cur.mark = pickMark(cur.mark, mark);
  }

  const touched = work.filter((w) => w.top >= 0).sort((a, b) => b.top - a.top);
  const ordered = [...touched, ...work.filter((w) => w.top < 0)];
  const marks = new Map<string, Mark>();
  for (const w of ordered) if (w.mark) marks.set(w.row.ref.key, w.mark);
  return { rows: ordered.map((w) => w.row), marks };
}

interface Item {
  row: TrackerRow;
  mark: Mark | null;
  /** Index of the last entry that moves the row to the top; -1 = not moved. */
  top: number;
}

/**
 * History mode: append each label unless it is already last. When the chain already ends with the
 * resulting sequence the write has landed and nothing is added.
 */
function appendRun(chain: string[], labels: string[]): string[] {
  const seq: string[] = [];
  for (const l of labels) {
    const prev = seq[seq.length - 1];
    if (prev === undefined || fold(prev) !== fold(l)) seq.push(l);
  }
  const tail = chain.slice(chain.length - seq.length);
  if (
    chain.length >= seq.length &&
    tail.every((c, i) => fold(c) === fold(seq[i]))
  )
    return chain;
  const out = [...chain];
  for (const l of seq) {
    const last = out[out.length - 1];
    if (last === undefined || fold(last) !== fold(l)) out.push(l);
  }
  return out;
}

function pickMark(prev: Mark | null | undefined, next: Mark): Mark {
  return prev === "waiting" || next === "waiting" ? "waiting" : "saving";
}
