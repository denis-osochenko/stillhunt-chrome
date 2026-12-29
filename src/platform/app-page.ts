import { browser } from "wxt/browser";

/** The page's views and their titles, named in one place (board HLD §5.1). */
export const APP_VIEWS = [
  { id: "board", title: "board" },
  { id: "settings", title: "settings" },
] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
/** The view an address hash that names no view addresses. */
export const DEFAULT_VIEW: AppView = "settings";
/** Places inside the Settings view that an address can name (my-details HLD §3 D9). */
export const APP_SECTIONS = ["my-details"] as const;
export type AppSection = (typeof APP_SECTIONS)[number];

/** The address hash, without "#", of a view or of a section in it. */
export const pagePath = (view: AppView, section?: AppSection): string =>
  section === undefined ? view : `${view}/${section}`;

/** Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path changes only the hash, never the query; `?onboarding=1` goes on the new-tab URL only. */
export async function openAppPage(
  view: AppView,
  opts?: { onboarding?: boolean; section?: AppSection },
): Promise<void> {
  const path = pagePath(view, opts?.section);
  const base = browser.runtime.getURL("/options.html");
  const contexts = await browser.runtime.getContexts({
    contextTypes: ["TAB"],
  });
  const open = contexts.find((c) => c.documentUrl?.startsWith(base));
  if (open) {
    const url = new URL(open.documentUrl ?? base);
    url.hash = path;
    await browser.tabs.update(open.tabId, {
      active: true,
      url: url.toString(),
    });
    await browser.windows.update(open.windowId, { focused: true });
    return;
  }
  await browser.tabs.create({
    url: base + (opts?.onboarding === true ? "?onboarding=1" : "") + "#" + path,
  });
}
