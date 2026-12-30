/** add-page HLD §5: the side-effecting dependencies of the toolbar popup. */
import type { Draft } from "@/service/contract/drafts";
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { FileServices } from "@/ui/storage/excel/services";
import type { SiteServices } from "@/ui/shared/site-access";

export interface PopupServices {
  rpc: typeof callRpc;
  snapshots: {
    read: () => Promise<TrackerSnapshot | null>;
    subscribe: (cb: (s: TrackerSnapshot) => void) => () => void;
  };
  sites: SiteServices;
  /** Chrome's question for access to an Excel tracker. */
  files: Pick<FileServices, "ask">;
  /** The focused tab of the current window; null when there is none. */
  activeTab: () => Promise<{ id: number; url: string } | null>;
  drafts: {
    read: (tabId: number) => Promise<Draft | null>;
    write: (tabId: number, d: Draft) => Promise<void>;
    drop: (tabId: number) => Promise<void>;
  };
  /** Opens the settings page; `onboarding` starts it in set-up mode, `restart` also when a set-up is open there. */
  openOptions: (onboarding: boolean, restart?: boolean) => Promise<void>;
  /** Opens the app page on the Board view (board HLD §10). */
  openBoard: () => Promise<void>;
  /** Opens Settings at the My details section (my-details HLD §10). */
  openDetails: () => Promise<void>;
  /** Writes text to the clipboard; called straight from a click. */
  copy: (text: string) => Promise<void>;
  openSheet: (url: string) => Promise<void>;
  close: () => void;
}
