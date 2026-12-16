import { STORAGE_KEYS, readKey, watchKey } from "../platform/storage";
import { PAGE_HEALTH_STATES, type PageHealth } from "../sites/types";

/** What the worker's "site.health" handler stores in storage.local. */
export interface SiteHealth {
  siteId: string;
  state: PageHealth;
  at: number;
}

/** Stored values are untrusted after an upgrade or a bad write: anything else reads as null. */
export function parseSiteHealth(v: unknown): SiteHealth | null {
  if (typeof v !== "object" || v === null) return null;
  const { siteId, state, at } = v as Record<string, unknown>;
  if (
    typeof siteId !== "string" ||
    typeof at !== "number" ||
    !Number.isFinite(at) ||
    !(PAGE_HEALTH_STATES as readonly unknown[]).includes(state)
  )
    return null;
  return { siteId, state: state as PageHealth, at };
}

export async function readSiteHealth(): Promise<SiteHealth | null> {
  return parseSiteHealth(
    await readKey<unknown>("local", STORAGE_KEYS.siteHealth),
  );
}

export function onSiteHealth(cb: (h: SiteHealth | null) => void): () => void {
  return watchKey<unknown>("local", STORAGE_KEYS.siteHealth, (v) =>
    cb(parseSiteHealth(v)),
  );
}
