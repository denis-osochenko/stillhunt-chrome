import { browser } from "wxt/browser";

/** The page's views and their titles, named in one place (board HLD §5.1). */
export const APP_VIEWS = [
  { id: "board", title: "board" },
  { id: "settings", title: "settings" },
] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
/** The view an address hash that names no view addresses. */
export const DEFAULT_VIEW: AppView = "settings";
/** The hash that asks an open page for set-up; the page turns it back into `#settings` (board HLD §5.3). */
export const SETUP_HASH = "#setup";

/** Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path changes only the hash, never the query; with `onboarding` the hash is `#setup`. `?onboarding=1` goes on the new-tab URL only. */
export async function openAppPage(
  view: AppView,
  opts?: { onboarding?: boolean },
): Promise<void> {
  const base = browser.runtime.getURL("/options.html");
  const contexts = await browser.runtime.getContexts({
    contextTypes: ["TAB"],
  });
  const open = contexts.find((c) => c.documentUrl?.startsWith(base));
  if (open) {
    const url = new URL(open.documentUrl ?? base);
    url.hash = opts?.onboarding === true ? SETUP_HASH : view;
    await browser.tabs.update(open.tabId, {
      active: true,
      url: url.toString(),
    });
    await browser.windows.update(open.windowId, { focused: true });
    return;
  }
  await browser.tabs.create({
    url: base + (opts?.onboarding === true ? "?onboarding=1" : "") + "#" + view,
  });
}
