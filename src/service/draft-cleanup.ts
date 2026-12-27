import { clearDrafts, dropDraft } from "./contract/drafts";
import { removedDetailStore } from "./detail-writes";

/** The two browser events that end a draft's life. */
export interface DraftCleanupEvents {
  tabRemoved: { addListener: (cb: (tabId: number) => void) => void };
  startup: { addListener: (cb: () => void) => void };
}

/**
 * add-page HLD §5.3: a closed tab's draft goes with it; a fresh browser start begins clean,
 * without the detail kept for Undo (my-details HLD §6.3).
 * Call synchronously at the top level of the worker so the listeners wake it.
 */
export function registerDraftCleanup(events: DraftCleanupEvents): void {
  events.tabRemoved.addListener((tabId) => void dropDraft(tabId));
  events.startup.addListener(() => {
    void clearDrafts();
    void removedDetailStore.clear();
  });
}
