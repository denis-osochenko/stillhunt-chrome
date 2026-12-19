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
 * setAccessLevel is tried again on the next call. It never throws and never
 * waits for a retry, so a persistent failure does not block the extension.
 */
export function createStorageInit(): () => Promise<void> {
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
            "Could not restrict storage access; the tracker copy stays readable by the content script on LinkedIn pages. Will retry.",
            e,
          );
        }
      }
    }
    if (prepared) return;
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
  };
}
