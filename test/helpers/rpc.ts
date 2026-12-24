import { vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

export interface TestSender {
  id?: string;
  url?: string;
  documentId?: string;
}

/** An extension page of this extension (options, popup). */
export const PAGE_SENDER: TestSender = {
  id: "test-extension-id",
  url: "chrome-extension://test-extension-id/options.html",
};
/** A content script of this extension running on a web page. */
export const CONTENT_SENDER: TestSender = {
  id: "test-extension-id",
  url: "https://www.linkedin.com/jobs/",
};

/** Sends through the registered onMessage listeners with a chosen sender (fakeBrowser always sends `{}`). */
export function sendAs(sender: TestSender, message: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    void (async () => {
      try {
        const results = await fakeBrowser.runtime.onMessage.trigger(
          message,
          sender,
          resolve,
        );
        if (!results.some((r) => (r as unknown) === true)) resolve(undefined);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    })();
  });
}

/** Makes runtime.sendMessage (and so callRpc) carry `sender`. Undo with vi.restoreAllMocks(). */
export function sendMessagesAs(sender: TestSender): void {
  vi.spyOn(fakeBrowser.runtime, "sendMessage").mockImplementation(((
    message: unknown,
  ) => sendAs(sender, message)) as typeof fakeBrowser.runtime.sendMessage);
}
