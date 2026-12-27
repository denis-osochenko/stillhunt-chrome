import { browser } from "wxt/browser";

/** The page's views and their titles, named in one place (board HLD §5.1). */
export const APP_VIEWS = [
  { id: "board", title: "board" },
  { id: "settings", title: "settings" },
] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
/** A part of Settings an address can point at (my-details HLD §7). */
export type SettingsSection = "my-details";
/** The view an address hash that names no view addresses. */
export const DEFAULT_VIEW: AppView = "settings";

/** Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path changes only the hash, never the query; `?onboarding=1` goes on the new-tab URL only. `section` goes behind the view: `#settings/my-details`. */
export async function openAppPage(
  view: AppView,
  opts?: { onboarding?: boolean; section?: SettingsSection },
): Promise<void> {
  const hash = opts?.section === undefined ? view : `${view}/${opts.section}`;
  const base = browser.runtime.getURL("/options.html");
  const contexts = await browser.runtime.getContexts({
    contextTypes: ["TAB"],
  });
  const open = contexts.find((c) => c.documentUrl?.startsWith(base));
  if (open) {
    const url = new URL(open.documentUrl ?? base);
    url.hash = hash;
    await browser.tabs.update(open.tabId, {
      active: true,
      url: url.toString(),
    });
    await browser.windows.update(open.windowId, { focused: true });
    return;
  }
  await browser.tabs.create({
    url: base + (opts?.onboarding === true ? "?onboarding=1" : "") + "#" + hash,
  });
}
