import {
  STORAGE_KEYS,
  migrateStorage,
  readKey,
  restrictStorage,
} from "@/platform/storage";
import { readSnapshot, writePageSnapshot } from "./contract/snapshot";

/**
 * Returns the worker's storage setup: lock down storage, migrate, rebuild a
 * missing sh:page. Each call retries what has not succeeded yet, so a failed
 * setAccessLevel is tried again on the next call. It never throws. Resolves
 * true once storage.local and storage.sync are restricted; false means the
 * caller must not store tracker data.
 */
export function createStorageInit(): () => Promise<boolean> {
  let restricted = false;
  let prepared = false;
  let reported = false;
  return async () => {
    if (!restricted) {
      try {
        await restrictStorage();
        restricted = true;
      } catch (e) {
        // Once per worker start: the retry runs on every page load.
        if (!reported) {
          reported = true;
          console.error(
            "Could not restrict storage access; the tracker copy stays readable by content scripts on job sites. Will retry.",
            e,
          );
        }
      }
    }
    if (prepared) return restricted;
    try {
      await migrateStorage();
      if ((await readKey("session", STORAGE_KEYS.page)) === undefined) {
        const snap = await readSnapshot();
        if (snap !== null) await writePageSnapshot(snap);
      }
      prepared = true;
    } catch (e) {
      console.error("Storage init failed; will retry", e);
    }
    return restricted;
  };
}
