/** Per-site opt-in state: the choice the user made (local) and whether the site is live (session). */
import { STORAGE_KEYS, readKey, watchKey, writeKey } from "@/platform/storage";

/** What the tracker sheet's Settings say about a site. */
export type SheetSiteValue = "On" | "Off" | null;

export interface SiteLocal {
  seen: SheetSiteValue;
  choice?: "On" | "Off";
  notHere?: true;
}

export type SitesRecord = Record<string, SiteLocal>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseSites(v: unknown): SitesRecord {
  if (!isRecord(v)) return {};
  const out: SitesRecord = {};
  for (const [id, raw] of Object.entries(v)) {
    if (!isRecord(raw)) continue;
    const seen = raw["seen"];
    if (seen !== "On" && seen !== "Off" && seen !== null) continue;
    const entry: SiteLocal = { seen };
    const choice = raw["choice"];
    if (choice === "On" || choice === "Off") entry.choice = choice;
    else if (choice !== undefined) continue;
    const notHere = raw["notHere"];
    if (notHere === true) entry.notHere = true;
    else if (notHere !== undefined) continue;
    out[id] = entry;
  }
  return out;
}

function parseSiteOn(v: unknown): Record<string, boolean> {
  if (!isRecord(v)) return {};
  const out: Record<string, boolean> = {};
  for (const [id, on] of Object.entries(v)) {
    if (typeof on === "boolean") out[id] = on;
  }
  return out;
}

export async function readSites(): Promise<SitesRecord> {
  return parseSites(await readKey<unknown>("local", STORAGE_KEYS.sites));
}

export function writeSites(r: SitesRecord): Promise<void> {
  return writeKey("local", STORAGE_KEYS.sites, r);
}

export function watchSites(cb: (r: SitesRecord) => void): () => void {
  return watchKey<unknown>("local", STORAGE_KEYS.sites, (v) =>
    cb(parseSites(v)),
  );
}

export async function readSiteOn(): Promise<Record<string, boolean>> {
  return parseSiteOn(await readKey<unknown>("session", STORAGE_KEYS.siteOn));
}

export function writeSiteOn(r: Record<string, boolean>): Promise<void> {
  return writeKey("session", STORAGE_KEYS.siteOn, r);
}

export function watchSiteOn(
  cb: (r: Record<string, boolean>) => void,
): () => void {
  return watchKey<unknown>("session", STORAGE_KEYS.siteOn, (v) =>
    cb(parseSiteOn(v)),
  );
}
