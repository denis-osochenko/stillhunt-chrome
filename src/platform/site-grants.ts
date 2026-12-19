/** The only wrapper over chrome.permissions, chrome.scripting and tabs for opt-in job sites. */
import { browser } from "wxt/browser";

export interface SiteScript {
  id: string;
  matches: readonly string[];
  js: readonly string[];
  css: readonly string[];
}

export interface SiteGrants {
  contains(origins: readonly string[]): Promise<boolean>;
  remove(origins: readonly string[]): Promise<void>;
  /** Ids of the registered content scripts. */
  registered(): Promise<string[]>;
  register(s: SiteScript): Promise<void>;
  unregister(id: string): Promise<void>;
  /** Injects into the tabs already open on `origins`; a tab that fails is skipped. */
  injectOpenTabs(
    origins: readonly string[],
    js: readonly string[],
    css: readonly string[],
  ): Promise<void>;
  onAdded(cb: (origins: string[]) => void): void;
  onRemoved(cb: (origins: string[]) => void): void;
}

export function browserSiteGrants(): SiteGrants {
  return {
    contains: (origins) =>
      browser.permissions.contains({ origins: [...origins] }),
    async remove(origins) {
      await browser.permissions.remove({ origins: [...origins] });
    },
    async registered() {
      const scripts = await browser.scripting.getRegisteredContentScripts();
      return scripts.map((s) => s.id);
    },
    async register(s) {
      await browser.scripting.registerContentScripts([
        {
          id: s.id,
          matches: [...s.matches],
          js: [...s.js] as never,
          css: [...s.css] as never,
          persistAcrossSessions: true,
          runAt: "document_idle",
        },
      ]);
    },
    async unregister(id) {
      await browser.scripting.unregisterContentScripts({ ids: [id] });
    },
    async injectOpenTabs(origins, js, css) {
      const tabs = await browser.tabs.query({ url: [...origins] });
      for (const tab of tabs) {
        if (tab.id === undefined) continue;
        const target = { tabId: tab.id };
        try {
          if (css.length > 0)
            await browser.scripting.insertCSS({
              target,
              files: [...css] as never,
            });
          if (js.length > 0)
            await browser.scripting.executeScript({
              target,
              files: [...js] as never,
            });
        } catch {
          // Discarded, restricted or closed tab: skip it.
        }
      }
    },
    onAdded(cb) {
      browser.permissions.onAdded.addListener((p) => cb(p.origins ?? []));
    },
    onRemoved(cb) {
      browser.permissions.onRemoved.addListener((p) => cb(p.origins ?? []));
    },
  };
}
