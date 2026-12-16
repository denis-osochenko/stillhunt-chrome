import { browser } from "wxt/browser";
import { migrateStorage } from "./storage";

/** Migrates stored data on install and update; on a fresh install also opens the options page in onboarding mode. */
export function onInstalled({ reason }: { reason: string }): void {
  migrateStorage().catch((e: unknown) =>
    console.error("Storage migration failed", e),
  );
  if (reason !== "install") return;
  void browser.tabs.create({
    url: browser.runtime.getURL("/options.html?onboarding=1"),
  });
}
