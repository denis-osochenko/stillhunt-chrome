/** Changes to My details that build on earlier ones: what is kept of a removal or a refusal until then (my-details HLD §4.7, §4.9). */
import { TrackerError, type TrackerErrorInfo } from "@/errors";
import type { KeptDetail, TrackerBackend } from "@/backends/types";
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { goneText, type DetailChange } from "@/tracker/details";

/** The newest that are kept; what builds on a change follows it closely. */
export const NOTES_CAP = 20;

/** About the change with this `id`. */
export type DetailNote =
  | ({ id: string } & KeptDetail)
  /** A refused add or rename; `name` is what the row is still called, null when there is no row. */
  | { id: string; refused: TrackerErrorInfo; name: string | null };

function isNote(v: unknown): v is DetailNote {
  if (typeof v !== "object" || v === null) return false;
  const n = v as Record<string, unknown>;
  const at = (x: unknown) => typeof x === "object" && x !== null;
  return (
    typeof n["id"] === "string" &&
    ["removed", "renamed", "refused"].some((k) => at(n[k]))
  );
}

/** `sh:detail-notes` in storage.local, which content scripts cannot read; newest first. */
export const detailNotes = {
  async all(): Promise<DetailNote[]> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.detailNotes);
    return Array.isArray(v) ? v.filter(isNote) : [];
  },
  async read(id: string | undefined): Promise<DetailNote | undefined> {
    if (id === undefined) return undefined;
    return (await detailNotes.all()).find((n) => n.id === id);
  },
  async write(note: DetailNote): Promise<void> {
    const rest = (await detailNotes.all()).filter((n) => n.id !== note.id);
    await writeKey(
      "local",
      STORAGE_KEYS.detailNotes,
      [note, ...rest].slice(0, NOTES_CAP),
    );
  },
  /** Keeps only the notes `needed` says are still needed. */
  async keep(needed: (n: DetailNote) => boolean): Promise<void> {
    const all = await detailNotes.all();
    const kept = all.filter(needed);
    if (kept.length === 0) await detailNotes.clear();
    else if (kept.length !== all.length)
      await writeKey("local", STORAGE_KEYS.detailNotes, kept);
  },
  clear(): Promise<void> {
    return removeKey("local", STORAGE_KEYS.detailNotes);
  },
};

export type DetailNotes = typeof detailNotes;

const keptOf = (n: DetailNote | undefined): KeptDetail | undefined =>
  n && !("refused" in n) ? n : undefined;

/**
 * `change` as it has to run now. When the rename it builds on was refused, the row still has its old name.
 * Throws when the row was never added or is gone: the name then belongs to a row of somebody else.
 */
export async function followed(
  change: DetailChange,
  notes: DetailNotes,
): Promise<DetailChange> {
  // An Undo looks its row up itself: the removal may have been resolved already.
  if (change.kind === "restore") return change;
  const note = await notes.read(change.follows);
  if (!note || !("refused" in note)) return change;
  if (note.name !== null) return { ...change, name: note.name };
  throw change.kind === "remove" && note.refused.code !== "RowNotFound"
    ? new TrackerError("RowNotFound", goneText(change.name))
    : new TrackerError(note.refused.code, note.refused.message);
}

/** Runs one resolved change with what an earlier try, or the removal to undo, has kept. */
export async function runDetailChange(
  backend: TrackerBackend,
  change: DetailChange,
  notes: DetailNotes,
): Promise<void> {
  const { id, kind } = change;
  const source = kind === "restore" ? change.follows : id;
  const kept = keptOf(await notes.read(source));
  await backend.changeDetails(change, {
    ...(kept ? { kept } : {}),
    keep: async (row) => {
      if (id !== undefined) await notes.write({ id, ...row });
    },
  });
}

/**
 * Drops the note a finished change does not need any more; a removal keeps its own for Undo.
 * Only once the change is out of the queue: a repeat without its note takes another row for its own.
 */
export async function dropNote(
  change: DetailChange,
  notes: DetailNotes,
): Promise<void> {
  if (change.kind === "remove") return;
  const done = change.kind === "restore" ? change.follows : change.id;
  if (done !== undefined) await notes.keep((n) => n.id !== done);
}

/** Whether the change was for a row that was never added, or was gone at its rename: that has been told already. */
export async function isOrphan(
  { follows }: DetailChange,
  notes: DetailNotes,
): Promise<boolean> {
  const note = await notes.read(follows);
  return note !== undefined && "refused" in note && note.name === null;
}

/** Remembers a refused add or rename for the changes that build on it. */
export async function noteRefusal(
  change: DetailChange,
  refused: TrackerErrorInfo,
  notes: DetailNotes,
): Promise<void> {
  const { id, kind } = change;
  if (id === undefined || (kind !== "add" && kind !== "rename")) return;
  let name: string | null = null;
  // A row that is gone has no name: what follows must not reach another row.
  if (kind === "rename" && refused.code !== "RowNotFound")
    // Refused only because the row it renames was never added: there is still no row.
    name = await followed(change, notes).then(
      (c) => (c.kind === "rename" ? c.name : null),
      () => null,
    );
  await notes.write({ id, refused, name });
}
