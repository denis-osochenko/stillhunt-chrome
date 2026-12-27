/** Jobs of a file that share Company and Title, told apart by what is in them (Excel storage HLD §2 E12). */
import { rowKey } from "./keys";
import type { TrackerRow } from "./types";

const SEP = "\u0000";

const nameOf = (row: TrackerRow): string => rowKey(row.company, row.title);

/** The Company and Title part of a row's key: the whole key, unless the row shares them with another. */
export const jobName = (key: string): string =>
  key.split(SEP).slice(0, 2).join(SEP);

/** Whether a key was made for a job that shares its Company and Title. */
export const isTwinKey = (key: string): boolean => key !== jobName(key);

/** Everything a row holds but its place. */
const contentOf = (r: TrackerRow): string =>
  JSON.stringify([
    r.company,
    r.title,
    r.link ?? "",
    r.status,
    r.addedOn ?? "",
    r.updatedOn ?? "",
    r.salary ?? "",
    r.notes ?? "",
    Object.entries(r.extra),
  ]);

/** 64 bits of a text (two FNV-1a runs), enough to tell a handful of rows apart; nothing secret rests on it. */
function digest(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return [a, b].map((n) => (n >>> 0).toString(36)).join("-");
}

/** The key a row has among others of its name. */
export const twinKey = (row: TrackerRow): string =>
  nameOf(row) + SEP + digest(contentOf(row));

/** The rows in groups of the same key; only groups of two or more. */
function groups(
  rows: TrackerRow[],
  key: (r: TrackerRow) => string,
): TrackerRow[][] {
  const by = new Map<string, TrackerRow[]>();
  for (const r of rows) {
    const k = key(r);
    const had = by.get(k);
    if (had) had.push(r);
    else by.set(k, [r]);
  }
  return [...by.values()].filter((g) => g.length > 1);
}

/**
 * Gives every job that shares its Company and Title a key of its own, made of its content: a key read earlier then
 * finds the same job or none, never the other one. Rows with the same content count, "1/2" and "2/2": the total is
 * part of the key, so no key of a row stands for another once one of them changed.
 */
export function tellApart(rows: TrackerRow[]): TrackerRow[] {
  const keys = new Map<TrackerRow, string>();
  for (const twins of groups(rows, nameOf)) {
    for (const r of twins) keys.set(r, twinKey(r));
    for (const same of groups(twins, twinKey))
      same.forEach((r, i) =>
        keys.set(r, `${twinKey(r)}#${i + 1}/${same.length}`),
      );
  }
  if (keys.size === 0) return rows;
  return rows.map((r) => {
    const key = keys.get(r);
    return key === undefined ? r : { ...r, ref: { ...r.ref, key } };
  });
}

/**
 * The key in a new reading of the job that had `key` in the one before. A job that shares its name gets another key
 * with every change; it is the one left when the unchanged others are taken away. `key` itself when that is not clear.
 */
export function followJob(
  key: string,
  before: TrackerRow[],
  after: TrackerRow[],
): string {
  if (after.some((r) => r.ref.key === key)) return key;
  const was = before.find((r) => r.ref.key === key);
  if (was === undefined) return key;
  const name = nameOf(was);
  const left = after.filter((r) => nameOf(r) === name);
  for (const other of before) {
    if (other === was || nameOf(other) !== name) continue;
    const at = left.findIndex((r) => contentOf(r) === contentOf(other));
    if (at >= 0) left.splice(at, 1);
  }
  const [only, second] = left;
  if (only === undefined) return key;
  if (second === undefined) return only.ref.key;
  return left.find((r) => contentOf(r) === contentOf(was))?.ref.key ?? key;
}
