import { browser } from "wxt/browser";

/** A toolbar icon click opens the options page. */
export function registerActionClick(openOptions: () => Promise<void>): void {
  browser.action.onClicked.addListener(() => {
    void openOptions();
  });
}
