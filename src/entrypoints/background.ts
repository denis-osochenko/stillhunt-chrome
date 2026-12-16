import { SheetsClient } from "../backends/google-sheets/client";
import { dropToken, getToken } from "../platform/auth";
import { registerActionClick } from "../platform/action";
import { onInstalled } from "../platform/install";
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
