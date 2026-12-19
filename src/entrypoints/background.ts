import { SheetsClient } from "../backends/google-sheets/client";
import { openAppPage } from "../platform/app-page";
import { dropToken, getToken } from "../platform/auth";
import { onInstalled } from "../platform/install";
import { registerDraftCleanup } from "../service/draft-cleanup";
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
  registerDraftCleanup({
    tabRemoved: browser.tabs.onRemoved,
    startup: browser.runtime.onStartup,
  });
  const openOptions = () => openAppPage("settings");
  startWorker({
    invalidate: backends.invalidate,
    service: new TrackerService({ backends, now: Date.now }),
    openOptions,
    ready,
    onOnline: (cb) => self.addEventListener("online", cb),
  });
});
