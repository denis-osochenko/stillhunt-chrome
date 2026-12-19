import "@/content/style.css";
import { PRODUCT_NAME } from "@/config";
import {
  isContextInvalidated,
  startPage,
  type PageHandle,
} from "@/content/page";
import { callRpc } from "@/service/contract/tracker-rpc";
import {
  onPageSnapshot,
  readPageSnapshot,
} from "@/service/contract/page-snapshot";
import { readSiteOn, watchSiteOn } from "@/service/contract/sites";
import { adapterById } from "@/sites/registry";
import { onContextGone, startOnce } from "@/platform/start-once";

export default defineContentScript({
  matches: ["https://www.linkedin.com/*"],
  runAt: "document_idle",
  registration: "runtime",
  main(ctx) {
    const adapter = adapterById("linkedin");
    if (!adapter) return;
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
          snapshot: () => guard(readPageSnapshot),
          onSnapshot: onPageSnapshot,
          load: (force) => guard(() => callRpc("page.load", { force })),
          reload: () => location.reload(),
          openOptions: () => {
            guard(() => callRpc("ui.openOptions", undefined)).catch(() => {});
          },
          reportHealth: (state) => {
            if (state !== "ok")
              console.warn(
                `[${PRODUCT_NAME}] ${adapter.name}: ${state === "layout-changed" ? "results list found but no job cards recognized; the page layout may have changed" : "the page language is not supported"}.`,
              );
            guard(() =>
              callRpc("site.health", { siteId: adapter.id, state }),
            ).catch(() => {});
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
      readSiteOn,
      watchSiteOn,
      flagHolder: globalThis as { __shPage?: boolean },
    });
  },
});
