import { browser } from "wxt/browser";
import { migrateStorage } from "./storage";

/**
 * Migrates stored data on install and update; on a fresh install also opens the options page in onboarding mode.
 * `updated` runs after an update of the extension: the stored copy of the tracker may lack what this version reads (my-details HLD §5).
 */
export function onInstalled(
  { reason }: { reason: string },
  updated: () => Promise<unknown>,
): void {
  migrateStorage().catch((e: unknown) =>
    console.error("Storage migration failed", e),
  );
  if (reason === "update")
    updated().catch((e: unknown) =>
      console.warn("Could not read the tracker after the update", e),
    );
  if (reason !== "install") return;
  void browser.tabs.create({
    url: browser.runtime.getURL("/options.html?onboarding=1"),
  });
}
