/**
 * Rows taken out of My details, kept for Undo under the id of the removal (my-details HLD §6.2).
 * In storage.local, which content scripts cannot read, and not for long: they are the user's data.
 */
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import type { RemovedDetail } from "@/tracker/details";

/** Each open Settings page offers one Undo at most. */
const KEPT = 5;
const KEPT_MS = 24 * 60 * 60 * 1000;

interface Kept {
  id: string;
  at: number;
  /** configKey() of the tracker the row was in. */
  target?: string;
  removed: RemovedDetail;
}

const read = async (now: number): Promise<Kept[]> => {
  const v = await readKey<Kept[]>("local", STORAGE_KEYS.removed);
  return Array.isArray(v) ? v.filter((k) => now - k.at < KEPT_MS) : [];
};

export const removedRows = {
  async keep(row: Kept): Promise<void> {
    const others = (await read(row.at)).filter((k) => k.id !== row.id);
    await writeKey(
      "local",
      STORAGE_KEYS.removed,
      [row, ...others].slice(0, KEPT),
    );
  },
  async find(
    id: string,
    target: string | undefined,
    now: number,
  ): Promise<RemovedDetail | undefined> {
    const row = (await read(now)).find((k) => k.id === id);
    return row?.target === target ? row?.removed : undefined;
  },
  /** Deletes what is too old; the user was told so. */
  async prune(now: number): Promise<void> {
    const all = await readKey<Kept[]>("local", STORAGE_KEYS.removed);
    if (all === undefined || all === null) return;
    const left = await read(now);
    if (left.length === 0) await this.clear();
    else if (left.length < all.length)
      await writeKey("local", STORAGE_KEYS.removed, left);
  },
  clear(): Promise<void> {
    return removeKey("local", STORAGE_KEYS.removed);
  },
};
