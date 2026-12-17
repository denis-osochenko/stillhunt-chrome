import { SheetsClient } from "../backends/google-sheets/client";
import { dropToken, getToken } from "../platform/auth";
import { registerActionClick } from "../platform/action";
import { onInstalled } from "../platform/install";
import { clearDrafts, dropDraft } from "../service/drafts";
import { createStorageInit } from "../service/storage-init";
import { createBackendFactory } from "../service/backend-factory";
import { TrackerService } from "../service/tracker-service";
import { startWorker } from "../service/worker";

function defaultSheetsClient(): SheetsClient {
  return new SheetsClient({ token: getToken, dropToken });
}

export default defineBackground(() => {
  const ready = createStorageInit();
  const backends = createBackendFactory({ client: defaultSheetsClient() });
  browser.runtime.onInstalled.addListener(onInstalled);
  // add-page HLD §5.3: a closed tab's draft goes with it; a fresh browser start begins clean.
  browser.tabs.onRemoved.addListener((tabId) => void dropDraft(tabId));
  browser.runtime.onStartup.addListener(() => void clearDrafts());
  const openOptions = () => browser.runtime.openOptionsPage();
  registerActionClick(openOptions);
  startWorker({
    invalidate: backends.invalidate,
    service: new TrackerService({ backends, now: Date.now }),
    openOptions,
    ready,
    onOnline: (cb) => self.addEventListener("online", cb),
  });
});
