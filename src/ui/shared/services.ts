/** The side-effecting dependencies of the options page, passed down through Svelte context. */
import { getContext, setContext } from "svelte";
import type { getToken } from "@/platform/auth";
import type { pickWorkbook, saveWorkbook } from "@/platform/file-picker";
import type { requestRegistered } from "@/platform/file-handles";
import type { pickFolder, pickSpreadsheet } from "@/platform/picker-client";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { SiteHealth } from "@/service/contract/site-health";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SiteServices } from "./site-access";

export interface Services {
  rpc: typeof callRpc;
  auth: { getToken: typeof getToken; signOut: () => Promise<void> };
  pick: { spreadsheet: typeof pickSpreadsheet; folder: typeof pickFolder };
  /**
   * The system file dialogs and the handle registry (PRD §4.3, §4.4, §5).
   * `open`/`save` return null when the dialog was closed; `requestAccess` asks
   * Chrome for change access on a registered file, in the page's click.
   */
  files: {
    open: typeof pickWorkbook;
    save: typeof saveWorkbook;
    register: (handle: FileSystemFileHandle) => Promise<string>;
    requestAccess: typeof requestRegistered;
  };
  snapshots: {
    read: () => Promise<TrackerSnapshot | null>;
    subscribe: (cb: (s: TrackerSnapshot) => void) => () => void;
  };
  /** Last page-health report of each site, in catalog order; empty when none or malformed. */
  health: {
    read: () => Promise<SiteHealth[]>;
    subscribe: (cb: (h: SiteHealth[]) => void) => () => void;
  };
  sites: SiteServices;
  about: { version: string; privacyUrl: string; issuesUrl: string };
}

/** Context key; tests pass it to `render(..., { context })`. */
export const SERVICES_KEY = Symbol("services");

/** Call during component initialisation; descendants read it with `getServices`. */
export function setServices(s: Services): void {
  setContext(SERVICES_KEY, s);
}

export function getServices(): Services {
  const s = getContext<Services | undefined>(SERVICES_KEY);
  if (s === undefined) throw new Error("Services context is not set");
  return s;
}
