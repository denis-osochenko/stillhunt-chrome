import { browser } from "wxt/browser";

/** The page's views and their titles, named in one place (board HLD §5.1). */
export const APP_VIEWS = [
  { id: "board", title: "board" },
  { id: "settings", title: "settings" },
] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
/** The view an address hash that names no view addresses. */
export const DEFAULT_VIEW: AppView = "settings";

/** The set-up route on the focus path (the App shows set-up for this hash). */
const SETUP_ROUTE = "setup";

/** excel PRD §7.1: the view the job-site Tracker button opens: the board, where Allow is, when Chrome withdrew the file's access; otherwise the settings. */
export function trackerButtonView(
  s: { backend: string | null; error?: { code: string } } | null,
): AppView {
  return s?.backend === "excel" && s.error?.code === "FileAccess"
    ? "board"
    : "settings";
}

/** Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path changes only the hash, never the query; `?onboarding=1` goes on the new-tab URL only. `onboarding` on the focus path switches to set-up (excel PRD §7.2). */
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
    url.hash = opts?.onboarding === true ? SETUP_ROUTE : view;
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
