/** Job sites PRD §6 and §9: what the settings switch, its line and the nudge show for one site. */
import { SITES, type SiteEntry } from "@/sites/catalog";
import type { SitesRecord } from "@/service/contract/sites";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { canWrite } from "./can-write";
import { resolveSiteSetting } from "@/tracker/settings";

export interface SiteViewInput {
  sheet: "On" | "Off" | null;
  granted: boolean;
  notHere: boolean;
  readOnly: boolean;
  /** The tracker cannot be written though it is not view-only: nothing is offered. */
  blocked?: boolean;
}

export interface SiteView {
  switchOn: boolean;
  line: "notAllowed" | "viewOnly" | null;
  nudge: boolean;
}

export function siteView(i: SiteViewInput): SiteView {
  return {
    switchOn: i.granted,
    line: i.readOnly
      ? "viewOnly"
      : i.sheet === "On" && !i.granted
        ? "notAllowed"
        : null,
    nudge:
      i.sheet === "On" &&
      !i.granted &&
      !i.notHere &&
      !i.readOnly &&
      i.blocked !== true,
  };
}

/** The first catalog site the nudge is for; null without a snapshot or schema. */
export function nudgeSite(
  snapshot: TrackerSnapshot | null,
  granted: Record<string, boolean>,
  sites: SitesRecord,
): SiteEntry | null {
  if (snapshot === null || snapshot.schema === null) return null;
  const schema = snapshot.schema;
  return (
    SITES.find(
      (site) =>
        siteView({
          sheet: resolveSiteSetting(schema, site.setting).value,
          granted: granted[site.id] ?? false,
          notHere: sites[site.id]?.notHere === true,
          readOnly: snapshot.readOnly === true,
          blocked: snapshot.backend === "excel" && !canWrite(snapshot),
        }).nudge,
    ) ?? null
  );
}
