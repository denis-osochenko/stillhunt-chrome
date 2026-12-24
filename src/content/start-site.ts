import { browser } from "wxt/browser";
import { PRODUCT_NAME } from "@/config";
import type { PageHealth, SiteAdapter } from "@/sites/types";
import { onContextGone, startOnce } from "@/platform/start-once";
import type { PageSnapshot } from "@/tracker/page-view";
import { isContextInvalidated, startPage, type PageHandle } from "./page";

/** What a site script needs from the extension; the entrypoint supplies it (content may not import the service). */
export interface SiteServices {
  snapshot(): Promise<PageSnapshot | null>;
  onSnapshot(cb: (s: PageSnapshot) => void): () => void;
  load(force: boolean): Promise<PageSnapshot>;
  openOptions(): Promise<void>;
  /** Opens the board page (PRD §7.1: the job-site button's click without file access). */
  openBoard(): Promise<void>;
  reportHealth(siteId: string, state: PageHealth): Promise<void>;
  readSiteOn(): Promise<Record<string, boolean>>;
  watchSiteOn(cb: (r: Record<string, boolean>) => void): () => void;
}

const WARNINGS: Record<Exclude<PageHealth, "ok">, string> = {
  "layout-changed":
    "results list found but no job cards recognized; the page layout may have changed",
  "unsupported-language": "the page language is not supported",
};

/** The whole start-up path of a site content script. */
export function startSite(opts: {
  adapter: SiteAdapter;
  ctx: { onInvalidated(cb: () => void): void };
  services: SiteServices;
}): void {
  const { adapter, ctx, services } = opts;
  void startOnce({
    start: () => {
      // guard reads it only in promise callbacks, after startPage returned.
      const handle: { page?: PageHandle } = {};
      // A call made after the extension was updated rejects with "context invalidated".
      const guard = <T>(call: () => Promise<T>): Promise<T> =>
        new Promise<T>((resolve) => resolve(call())).catch((err: unknown) => {
          if (isContextInvalidated(err)) handle.page?.orphan();
          throw err;
        });
      const page = startPage({
        document,
        adapter,
        MutationObserver,
        snapshot: () => guard(services.snapshot),
        onSnapshot: services.onSnapshot,
        load: (force) => guard(() => services.load(force)),
        reload: () => location.reload(),
        openOptions: () => {
          guard(services.openOptions).catch(() => {});
        },
        openBoard: () => {
          guard(services.openBoard).catch(() => {});
        },
        reportHealth: (state) => {
          if (state !== "ok")
            console.warn(
              `[${PRODUCT_NAME}] ${adapter.name}: ${WARNINGS[state]}.`,
            );
          guard(() => services.reportHealth(adapter.id, state)).catch(() => {});
        },
        formatTime: (ms) =>
          new Date(ms).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
      });
      handle.page = page;
      ctx.onInvalidated(
        onContextGone(
          () => browser.runtime?.id !== undefined,
          () => page.orphan(),
        ),
      );
      return page;
    },
    siteId: adapter.id,
    readSiteOn: services.readSiteOn,
    watchSiteOn: services.watchSiteOn,
    flagHolder: globalThis as { __shPage?: boolean },
  });
}
