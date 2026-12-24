/** Opt-in job sites: keeps content-script registration, the siteOn flags and the per-site choice in step (job-sites HLD §5). */
import { TrackerError } from "@/errors";
import type { SiteGrants } from "@/platform/site-grants";
import { SITES, scriptId, siteById } from "@/sites/catalog";
import type { SiteEntry, SiteSettingKey } from "@/sites/catalog";
import { resolveSiteSetting } from "@/tracker/settings";
import type { WriteOutcome } from "./contract/outcomes";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { SiteLocal, SitesRecord } from "./contract/sites";

export interface SiteAccessDeps {
  grants: SiteGrants;
  sites: { read(): Promise<SitesRecord>; write(r: SitesRecord): Promise<void> };
  siteOn: { write(r: Record<string, boolean>): Promise<void> };
  queueSetting(key: SiteSettingKey, value: "On" | "Off"): Promise<WriteOutcome>;
}

export interface SiteAccess {
  sync(): Promise<void>;
  onGranted(origins: string[]): Promise<void>;
  onRevoked(origins: string[]): Promise<void>;
  onSnapshot(s: TrackerSnapshot): Promise<void>;
  choose(siteId: string, on: boolean): Promise<WriteOutcome>;
  dismiss(siteId: string): Promise<void>;
  disconnect(): Promise<void>;
}

function intersects(site: SiteEntry, origins: readonly string[]): boolean {
  return site.origins.some((o) => origins.includes(o));
}

function unknownSite(): TrackerError {
  return new TrackerError("BadRequest", "Unknown site");
}

export function createSiteAccess(d: SiteAccessDeps): SiteAccess {
  let chain: Promise<unknown> = Promise.resolve();
  // One chain: a failure rejects only its own caller, the next call still runs.
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };

  async function syncNow(): Promise<void> {
    const registered = new Set(await d.grants.registered());
    const on: Record<string, boolean> = {};
    for (const site of SITES) {
      const granted = await d.grants.contains(site.origins);
      const id = scriptId(site);
      if (granted && !registered.has(id)) {
        await d.grants.register({
          id,
          matches: site.origins,
          js: [site.script],
          css: site.css,
        });
      } else if (!granted && registered.has(id)) {
        await d.grants.unregister(id);
      }
      on[site.id] = granted;
    }
    await d.siteOn.write(on);
  }

  const entryOf = (r: SitesRecord, id: string): SiteLocal =>
    r[id] ? { ...r[id] } : { seen: null };

  async function patch(
    ids: string[],
    fn: (e: SiteLocal) => void,
  ): Promise<void> {
    const r = { ...(await d.sites.read()) };
    for (const id of ids) {
      const e = entryOf(r, id);
      fn(e);
      r[id] = e;
    }
    await d.sites.write(r);
  }

  return {
    sync: () => serial(syncNow),

    onGranted: (origins) =>
      serial(async () => {
        const hit = SITES.filter((s) => intersects(s, origins));
        if (hit.length === 0) return;
        await syncNow();
        for (const s of hit) {
          await d.grants.injectOpenTabs(origins, [s.script], s.css);
        }
        await patch(
          hit.map((s) => s.id),
          (e) => {
            delete e.notHere;
          },
        );
      }),

    onRevoked: (origins) =>
      serial(async () => {
        const hit = SITES.filter((s) => intersects(s, origins));
        if (hit.length === 0) return;
        await syncNow();
        await patch(
          hit.map((s) => s.id),
          (e) => {
            e.notHere = true;
          },
        );
      }),

    onSnapshot: (s) =>
      serial(async () => {
        if (!s.schema) return;
        const record = await d.sites.read();
        const next: SitesRecord = { ...record };
        let changed = false;
        for (const site of SITES) {
          const value = resolveSiteSetting(s.schema, site.setting).value;
          const had = record[site.id];
          const entry: SiteLocal = had ? { ...had } : { seen: null };
          if (entry.choice) {
            // The local choice wins until the sheet has it, while its write is
            // queued or the tracker is view-only, or its file cannot be used
            // (excel LLD §8). An editable tracker with an
            // empty queue is final (the write failed, was cancelled, or this
            // is another tracker): re-baseline on the sheet without acting.
            const waiting =
              s.readOnly ||
              s.pendingWrites > 0 ||
              (s.backend === "excel" && s.error !== undefined);
            if (value !== entry.choice && waiting) continue;
            delete entry.choice;
            entry.seen = value;
          } else if (value !== entry.seen) {
            if (
              entry.seen === "On" &&
              value === "Off" &&
              (await d.grants.contains(site.origins))
            ) {
              await d.grants.remove(site.origins);
            }
            if (value === "On" && entry.seen !== "On") delete entry.notHere;
            entry.seen = value;
          } else {
            continue;
          }
          next[site.id] = entry;
          changed = true;
        }
        if (changed) await d.sites.write(next);
      }),

    choose: (siteId, on) =>
      serial(async () => {
        const site = siteById(siteId);
        if (!site) throw unknownSite();
        const value = on ? "On" : "Off";
        await patch([site.id], (e) => {
          e.choice = value;
        });
        if (!on && (await d.grants.contains(site.origins))) {
          await d.grants.remove(site.origins);
        }
        return d.queueSetting(site.setting, value);
      }),

    dismiss: (siteId) =>
      serial(async () => {
        const site = siteById(siteId);
        if (!site) throw unknownSite();
        await patch([site.id], (e) => {
          e.notHere = true;
        });
      }),

    disconnect: () =>
      serial(async () => {
        for (const site of SITES) {
          if (await d.grants.contains(site.origins)) {
            await d.grants.remove(site.origins);
          }
        }
        await d.sites.write({});
      }),
  };
}
