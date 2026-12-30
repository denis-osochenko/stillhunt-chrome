import { browser } from "wxt/browser";

/** The page's views and their titles, named in one place (board HLD §5.1). */
export const APP_VIEWS = [
  { id: "board", title: "board" },
  { id: "settings", title: "settings" },
] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
/** The view an address hash that names no view addresses. */
export const DEFAULT_VIEW: AppView = "settings";

/** The parts of Settings an address can name (my-details HLD §10); each is the id of its heading after `section-`. */
export const SETTINGS_SECTIONS = ["my-details"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The address hash that shows the view, or one section of Settings. */
export const hashOf = (view: AppView, section?: SettingsSection): string =>
  `#${view}${section === undefined ? "" : `/${section}`}`;

/** Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path changes only the hash, never the query; `?onboarding=1` goes on the new-tab URL only. */
export async function openAppPage(
  view: AppView,
  opts?: { onboarding?: boolean; section?: SettingsSection },
): Promise<void> {
  const hash = hashOf(view, opts?.section);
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
    url: base + (opts?.onboarding === true ? "?onboarding=1" : "") + hash,
  });
}
