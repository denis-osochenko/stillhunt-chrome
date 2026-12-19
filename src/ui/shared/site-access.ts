/** Page-side site services: optional host permissions, the opt-in record and the choose/dismiss RPCs. */
import { browser } from "wxt/browser";
import { siteById } from "@/sites/catalog";
import {
  readSites,
  watchSites,
  type SitesRecord,
} from "@/service/contract/sites";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { callRpc } from "@/service/contract/tracker-rpc";

export interface SiteServices {
  /** permissions.request for the site's origins. MUST be the first await in a click handler (user activation). Unknown id → false. */
  grant(siteId: string): Promise<boolean>;
  granted(siteId: string): Promise<boolean>;
  watchGrants(cb: () => void): () => void;
  read(): Promise<SitesRecord>;
  watch(cb: (r: SitesRecord) => void): () => void;
  choose(siteId: string, on: boolean): Promise<WriteOutcome>;
  dismiss(siteId: string): Promise<void>;
}

/** `rpc` is injectable so tests need no module mock (vitest runs with isolate: false). */
export function browserSiteServices(
  rpc: typeof callRpc = callRpc,
): SiteServices {
  return {
    grant(siteId) {
      // No await before request(): the click's user activation must survive.
      const site = siteById(siteId);
      if (site === null) return Promise.resolve(false);
      return browser.permissions.request({ origins: [...site.origins] });
    },
    async granted(siteId) {
      const site = siteById(siteId);
      if (site === null) return false;
      return browser.permissions.contains({ origins: [...site.origins] });
    },
    watchGrants(cb) {
      browser.permissions.onAdded.addListener(cb);
      browser.permissions.onRemoved.addListener(cb);
      return () => {
        browser.permissions.onAdded.removeListener(cb);
        browser.permissions.onRemoved.removeListener(cb);
      };
    },
    read: readSites,
    watch: watchSites,
    choose: (siteId, on) => rpc("site.choose", { siteId, on }),
    dismiss: async (siteId) => {
      await rpc("site.dismiss", { siteId });
    },
  };
}
