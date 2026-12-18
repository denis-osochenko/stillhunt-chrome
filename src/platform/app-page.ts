import { browser } from "wxt/browser";

/** Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path changes only the hash, never the query; `?onboarding=1` goes on the new-tab URL only. */
export async function openAppPage(
  view: "board" | "settings",
  opts?: { onboarding?: boolean },
): Promise<void> {
  const base = browser.runtime.getURL("/options.html");
  const contexts = await browser.runtime.getContexts({
    contextTypes: ["TAB"],
  });
  const open = contexts.find((c) => c.documentUrl?.startsWith(base));
  if (open) {
    const url = new URL(open.documentUrl ?? base);
    url.hash = view;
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
