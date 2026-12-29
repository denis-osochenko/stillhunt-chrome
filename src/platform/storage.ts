/** chrome.storage keys and thin typed helpers. Everything stored must survive a JSON round trip. */
import { browser } from "wxt/browser";
import { storageKey } from "@/config";

export const STORAGE_KEYS = {
  backend: storageKey("backend"), // storage.sync
  snapshot: storageKey("snapshot"), // storage.local
  queue: storageKey("queue"), // storage.local
  dropped: storageKey("dropped"), // storage.local: writes dropped at the retry cap
  siteHealth: storageKey("siteHealth"), // storage.local
  page: storageKey("page"), // storage.session: the minimal view a content script may read
  drafts: storageKey("drafts"), // storage.local: popup drafts by tab id
  access: storageKey("access"), // storage.local: view-only or editable, per tracker
  version: storageKey("version"), // storage.local
  account: storageKey("account"), // storage.local: { id } of the Google account that signed in
  theme: storageKey("theme"), // storage.sync: "light" or "dark", the extension pages' colour scheme
  board: storageKey("board"), // storage.local: the board view state (board HLD §9.3)
  boardDraft: storageKey("board-draft"), // storage.local: the add dialog's draft (board HLD §9.3)
  failed: storageKey("failed"), // storage.local: FailedWrite[], newest first (board HLD §8.4)
  removedDetails: storageKey("removedDetails"), // storage.local: the last rows removed in Settings, for Undo (my-details HLD §7)
  failedDetails: storageKey("failedDetails"), // storage.local: FailedDetail[], newest first (my-details HLD §7)
  sites: storageKey("sites"), // storage.local: per-site opt-in state, SitesRecord by site id
  siteOn: storageKey("siteOn"), // storage.session: whether each site's grant and script are live
} as const;

export type StorageArea = "local" | "sync" | "session";

/** Bump when a stored shape changes; migrateStorage drops what cannot be read any more. */
export const STORAGE_VERSION = 1;

/**
 * HLD §10: tracker data is for extension pages and the worker only. Content
 * scripts (job-site pages) may read just storage.session, which holds sh:page.
 */
export async function restrictStorage(): Promise<void> {
  await Promise.all([
    browser.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }),
    browser.storage.sync.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }),
    browser.storage.session.setAccessLevel({
      accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS",
    }),
  ]);
}

/**
 * A missing or different sh:version drops the snapshot and its page copy (both
 * rebuilt by the next load) and stamps the current version. The queue stays:
 * its reads validate each entry.
 */
export async function migrateStorage(): Promise<void> {
  if (
    (await readKey<number>("local", STORAGE_KEYS.version)) === STORAGE_VERSION
  )
    return;
  await removeKey("local", STORAGE_KEYS.snapshot);
  await removeKey("session", STORAGE_KEYS.page);
  await writeKey("local", STORAGE_KEYS.version, STORAGE_VERSION);
}

export async function readKey<T>(
  area: StorageArea,
  key: string,
): Promise<T | undefined> {
  const got = await browser.storage[area].get(key);
  return got[key] as T | undefined;
}

export async function writeKey<T>(
  area: StorageArea,
  key: string,
  value: T,
): Promise<void> {
  await browser.storage[area].set({ [key]: value });
}

export async function removeKey(area: StorageArea, key: string): Promise<void> {
  await browser.storage[area].remove(key);
}

/** Calls `cb` with each new value of `key` in `area`. Returns an unsubscribe function. */
export function watchKey<T>(
  area: StorageArea,
  key: string,
  cb: (value: T | undefined) => void,
): () => void {
  const listener = (
    changes: Record<string, { newValue?: unknown }>,
    changedArea: string,
  ): void => {
    if (changedArea !== area) return;
    const change = changes[key];
    if (change) cb(change.newValue as T | undefined);
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
