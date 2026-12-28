import { browser } from "wxt/browser";
import {
  readKey,
  removeKey,
  STORAGE_KEYS,
  watchKey,
  writeKey,
} from "./storage";

/** The page's views and their titles, named in one place (board HLD §5.1). */
export const APP_VIEWS = [
  { id: "board", title: "board" },
  { id: "settings", title: "settings" },
] as const;
export type AppView = (typeof APP_VIEWS)[number]["id"];
/** The view an address hash that names no view addresses. */
export const DEFAULT_VIEW: AppView = "settings";

/** The sections a page can be asked to scroll to and focus (my-details HLD §6). */
export type AppSection = "details";
const SECTIONS: readonly string[] = ["details"] satisfies AppSection[];
/** A request older than this is stale: the page it was meant for never took it. */
export const SECTION_REQUEST_MS = 15_000;

interface SectionRequest {
  section: AppSection;
  at: number;
  /** The tab the request is for; absent when the page is still to be opened. */
  tabId?: number;
}

/** A page opened to set a tracker up shows set-up whatever its hash says. */
const inSetUp = (url: string | undefined): boolean =>
  url !== undefined && new URL(url).searchParams.get("onboarding") === "1";

/**
 * Opens the extension page on `view`, or focuses the open one and switches its hash (board HLD §5.3). The focus path
 * changes only the hash, never the query; `?onboarding=1` goes on the new-tab URL only. A `section` is left in storage
 * for the page to take, so the address stays the view's own (my-details HLD §6.2). It is stored before the page is
 * touched, because the popup that asks may be closed the moment another tab comes to the front. A page in set-up
 * cannot show a section and is not reused for one.
 */
export async function openAppPage(
  view: AppView,
  opts?: { onboarding?: boolean; section?: AppSection },
): Promise<void> {
  const base = browser.runtime.getURL("/options.html");
  const contexts = await browser.runtime.getContexts({
    contextTypes: ["TAB"],
  });
  const pages = contexts.filter((c) => c.documentUrl?.startsWith(base));
  const section = opts?.section;
  const open =
    section === undefined
      ? pages[0]
      : pages.find((c) => !inSetUp(c.documentUrl));
  if (section !== undefined) {
    // Named for the page that comes to the front: another open Settings view must leave it alone.
    const request: SectionRequest = {
      section,
      at: Date.now(),
      ...(open ? { tabId: open.tabId } : {}),
    };
    await writeKey("local", STORAGE_KEYS.goTo, request);
  }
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

/** The id of the tab this page is in; undefined when it cannot be told. */
async function ownTabId(): Promise<number | undefined> {
  try {
    return (await browser.tabs.getCurrent())?.id;
  } catch {
    return undefined;
  }
}

/** The section the page was asked to show, once: the request is removed as it is read, and a stale or malformed one counts as none (my-details HLD §6). */
export async function takeSection(): Promise<AppSection | null> {
  const got = await readKey<Partial<SectionRequest>>(
    "local",
    STORAGE_KEYS.goTo,
  );
  if (got === undefined) return null;
  // Asked of another page: it stays for that page.
  if (typeof got?.tabId === "number" && got.tabId !== (await ownTabId()))
    return null;
  await removeKey("local", STORAGE_KEYS.goTo);
  const fresh =
    typeof got.at === "number" &&
    Math.abs(Date.now() - got.at) <= SECTION_REQUEST_MS;
  return fresh && SECTIONS.includes(got.section ?? "")
    ? (got.section ?? null)
    : null;
}

/** Calls `cb` when a section is asked for while the page is open. Returns an unsubscribe function. */
export function onSectionAsked(cb: () => void): () => void {
  return watchKey<unknown>("local", STORAGE_KEYS.goTo, (value) => {
    // A removal reports no new value; some stores say null.
    if (value !== undefined && value !== null) cb();
  });
}
