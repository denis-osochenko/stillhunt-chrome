import { STORAGE_KEYS, readKey, watchKey, writeKey } from "@/platform/storage";
import { SITES } from "@/sites/catalog";
import { PAGE_HEALTH_STATES, type PageHealth } from "@/sites/types";

/** One site's last report; the worker's "site.health" handler stores them per site id. */
export interface SiteHealth {
  siteId: string;
  state: PageHealth;
  at: number;
}

/** Stored values are untrusted after an upgrade or a bad write: malformed records are dropped; catalog order. */
export function parseSiteHealths(v: unknown): SiteHealth[] {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return [];
  const map = v as Record<string, unknown>;
  const out: SiteHealth[] = [];
  for (const { id } of SITES) {
    if (!Object.hasOwn(map, id)) continue;
    const r = map[id];
    if (typeof r !== "object" || r === null) continue;
    const { state, at } = r as Record<string, unknown>;
    if (
      typeof at !== "number" ||
      !Number.isFinite(at) ||
      !(PAGE_HEALTH_STATES as readonly unknown[]).includes(state)
    )
      continue;
    out.push({ siteId: id, state: state as PageHealth, at });
  }
  return out;
}

export async function readSiteHealths(): Promise<SiteHealth[]> {
  return parseSiteHealths(
    await readKey<unknown>("local", STORAGE_KEYS.siteHealth),
  );
}

export function onSiteHealths(cb: (h: SiteHealth[]) => void): () => void {
  return watchKey<unknown>("local", STORAGE_KEYS.siteHealth, (v) =>
    cb(parseSiteHealths(v)),
  );
}

/**
 * The worker's "site.health" writer. Reports run one after another: concurrent
 * read-modify-writes would drop each other's record. Only `siteIds` keys survive
 * a write, so a record of an older shape is dropped.
 */
export function createHealthWriter(
  now: () => number,
  siteIds: readonly string[] = SITES.map((s) => s.id),
): (siteId: string, state: PageHealth) => Promise<void> {
  let chain: Promise<void> = Promise.resolve();
  return (siteId, state) => {
    const write = chain.then(async () => {
      const stored = await readKey<unknown>("local", STORAGE_KEYS.siteHealth);
      const old =
        typeof stored === "object" && stored !== null
          ? (stored as Record<string, unknown>)
          : {};
      const kept = Object.fromEntries(
        siteIds
          .filter((id) => old[id] !== undefined)
          .map((id) => [id, old[id]]),
      );
      await writeKey("local", STORAGE_KEYS.siteHealth, {
        ...kept,
        [siteId]: { state, at: now() },
      });
    });
    chain = write.catch(() => {});
    return write;
  };
}
