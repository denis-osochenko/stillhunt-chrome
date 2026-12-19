/** Job sites PRD §6 and §9: what the settings switch, its line and the nudge show for one site. */

export interface SiteViewInput {
  sheet: "On" | "Off" | null;
  granted: boolean;
  notHere: boolean;
  readOnly: boolean;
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
    nudge: i.sheet === "On" && !i.granted && !i.notHere && !i.readOnly,
  };
}
