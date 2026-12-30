import { callRpc } from "./tracker-rpc";
import {
  onPageSnapshot,
  readPageSnapshot,
  type PageHealth,
} from "./page-snapshot";
import { readSiteOn, watchSiteOn } from "./sites";

/** The service calls a site content script makes. Matches SiteServices in src/content structurally. */
export function pageServices() {
  return {
    snapshot: readPageSnapshot,
    onSnapshot: onPageSnapshot,
    load: (force: boolean) => callRpc("page.load", { force }),
    openOptions: () => callRpc("ui.openOptions", undefined),
    openBoard: () => callRpc("ui.openBoard", undefined),
    reportHealth: (siteId: string, state: PageHealth) =>
      callRpc("site.health", { siteId, state }).then(() => undefined),
    readSiteOn,
    watchSiteOn,
  };
}
