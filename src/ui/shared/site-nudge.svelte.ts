/** Reactive state of the one-time site nudge (PRD §9), shared by the board and the popup. */
import { SITES } from "@/sites/catalog";
import type { SitesRecord } from "@/service/contract/sites";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SiteServices } from "./site-access";
import { nudgeSite } from "./site-state";

export interface SiteNudge {
  siteId: string;
  name: string;
}

export function createSiteNudge(
  sites: SiteServices,
  snapshot: () => TrackerSnapshot | null,
) {
  let granted = $state<Record<string, boolean>>({});
  let record = $state<SitesRecord>({});
  let stops: (() => void)[] = [];
  let stopped = false;

  const value = $derived.by<SiteNudge | null>(() => {
    const site = nudgeSite(snapshot(), granted, record);
    return site === null ? null : { siteId: site.id, name: site.name };
  });

  async function readGrants(): Promise<void> {
    const next: Record<string, boolean> = {};
    for (const s of SITES)
      next[s.id] = await sites.granted(s.id).catch(() => false);
    if (!stopped) granted = next;
  }

  return {
    get value() {
      return value;
    },
    start() {
      stopped = false;
      stops = [
        sites.watchGrants(() => void readGrants()),
        sites.watch((r) => {
          record = r;
        }),
      ];
      void readGrants();
      void sites
        .read()
        .then((r) => {
          if (!stopped) record = r;
        })
        .catch(() => {});
    },
    stop() {
      stopped = true;
      for (const f of stops) f();
      stops = [];
    },
    /** permissions.request must be the click's first call. */
    async allow(siteId: string): Promise<void> {
      const ok = await sites.grant(siteId);
      if (ok) granted = { ...granted, [siteId]: true };
    },
    async notHere(siteId: string): Promise<void> {
      record = {
        ...record,
        [siteId]: { seen: record[siteId]?.seen ?? null, notHere: true },
      };
      await sites.dismiss(siteId).catch(() => {});
    },
  };
}
