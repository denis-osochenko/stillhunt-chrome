import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import type { RemovedRow } from "@/backends/ops/detail-ops";

/** my-details HLD §6: at most this many removed rows are kept. */
export const REMOVED_CAP = 10;

/** A removed row under the token of its removal and the tracker it came from (`configKey`). */
interface Kept {
  token: string;
  target: string;
  row: RemovedRow;
}

function isKept(v: unknown): v is Kept {
  if (typeof v !== "object" || v === null) return false;
  const { token, target, row } = v as Record<string, unknown>;
  return (
    typeof token === "string" &&
    typeof target === "string" &&
    typeof row === "object" &&
    row !== null &&
    typeof (row as { name?: unknown }).name === "string" &&
    typeof (row as { value?: unknown }).value === "string" &&
    typeof (row as { row?: unknown }).row === "number" &&
    Array.isArray((row as { header?: unknown }).header)
  );
}

async function all(): Promise<Kept[]> {
  const v = await readKey<unknown>("local", STORAGE_KEYS.removed);
  return Array.isArray(v) ? v.filter(isKept) : [];
}

/** `sh:removed` in storage.local (my-details HLD D5): written before a row is deleted, read by its retry and by Undo. */
export const removedRowsStore = {
  async read(token: string, target: string): Promise<RemovedRow | null> {
    const kept = (await all()).find(
      (k) => k.token === token && k.target === target,
    );
    return kept?.row ?? null;
  },
  async keep(token: string, target: string, row: RemovedRow): Promise<void> {
    const others = (await all()).filter((k) => k.token !== token);
    await writeKey(
      "local",
      STORAGE_KEYS.removed,
      [{ token, target, row }, ...others].slice(0, REMOVED_CAP),
    );
  },
  clear(): Promise<void> {
    return removeKey("local", STORAGE_KEYS.removed);
  },
};
