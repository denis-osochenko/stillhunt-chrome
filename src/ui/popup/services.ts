/** add-page HLD §5: the side-effecting dependencies of the toolbar popup. */
import type { Draft } from "@/service/contract/drafts";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SiteServices } from "@/ui/shared/site-access";
import type { FileServices } from "@/ui/shared/file-access";

export interface PopupServices {
  rpc: typeof callRpc;
  snapshots: {
    read: () => Promise<TrackerSnapshot | null>;
    subscribe: (cb: (s: TrackerSnapshot) => void) => () => void;
  };
  sites: SiteServices;
  /** Access to an Excel tracker's file: the Add and Open board clicks ask for it (PRD §7.1). */
  files: FileServices;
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
  openSheet: (sheetId: string) => Promise<void>;
  close: () => void;
}
