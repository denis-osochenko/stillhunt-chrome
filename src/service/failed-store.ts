import type { TrackerErrorInfo } from "@/errors";
import { readKey, removeKey, writeKey } from "@/platform/storage";

/** At most this many failures are kept per list (board HLD §8.4). */
export const FAILED_CAP = 10;

/** Failures nobody was waiting for, newest first, until a page has shown them. */
export interface FailedStore<T> {
  read(): Promise<T[]>;
  append(w: T): Promise<void>;
  ack(ids: string[]): Promise<void>;
  clear(): Promise<void>;
}

interface Failure {
  id: string;
  error: TrackerErrorInfo;
  at: number;
}

/** A stored failure with these text fields; anything else is dropped on read. */
export function isFailure(
  v: unknown,
  textFields: readonly string[],
): v is Failure {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    ["id", ...textFields].every((k) => typeof o[k] === "string") &&
    typeof o.at === "number" &&
    typeof o.error === "object" &&
    o.error !== null &&
    typeof (o.error as { code?: unknown }).code === "string"
  );
}

/** One list under `key` in storage.local. */
export function createFailedStore<T extends Failure>(
  key: string,
  valid: (v: unknown) => v is T,
): FailedStore<T> {
  const read = async (): Promise<T[]> => {
    const v = await readKey<unknown>("local", key);
    return Array.isArray(v) ? v.filter(valid) : [];
  };
  return {
    read,
    async append(w) {
      const list = [w, ...(await read())].slice(0, FAILED_CAP);
      await writeKey("local", key, list);
    },
    async ack(ids) {
      const list = await read();
      const kept = list.filter((w) => !ids.includes(w.id));
      if (kept.length !== list.length) await writeKey("local", key, kept);
    },
    clear: () => removeKey("local", key),
  };
}
