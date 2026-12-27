/** add-page HLD §5: the side-effecting dependencies of the toolbar popup. */
import type { Draft } from "@/service/contract/drafts";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SiteServices } from "@/ui/shared/site-access";

export interface PopupServices {
  rpc: typeof callRpc;
  snapshots: {
    read: () => Promise<TrackerSnapshot | null>;
    subscribe: (cb: (s: TrackerSnapshot) => void) => () => void;
  };
  sites: SiteServices;
  /** The focused tab of the current window; null when there is none. */
  activeTab: () => Promise<{ id: number; url: string } | null>;
  drafts: {
    read: (tabId: number) => Promise<Draft | null>;
    write: (tabId: number, d: Draft) => Promise<void>;
    drop: (tabId: number) => Promise<void>;
  };
  /** Opens the settings page; `onboarding` starts it in set-up mode. */
  openOptions: (onboarding: boolean) => Promise<void>;
  /** Opens the app page on the Board view (board HLD §10). */
  openBoard: () => Promise<void>;
  /** Opens the settings page at My details (my-details HLD §4.11). */
  openDetails: () => Promise<void>;
  /** Writes to the clipboard; rejects when refused (my-details HLD §4.12). */
  copyText: (text: string) => Promise<void>;
  openSheet: (sheetId: string) => Promise<void>;
  close: () => void;
}
