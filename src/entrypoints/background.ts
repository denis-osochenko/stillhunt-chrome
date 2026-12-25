import { excelProvider } from "@/backends/excel/provider";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { SheetsClient } from "@/backends/google-sheets/client";
import { openAppPage } from "@/platform/app-page";
import { dropToken, getToken } from "@/platform/auth";
import { onInstalled } from "@/platform/install";
import { indexedDbHandles } from "@/platform/local-file";
import { browserSiteGrants } from "@/platform/site-grants";
import { onSnapshot } from "@/service/contract/snapshot";
import { readSites, writeSiteOn, writeSites } from "@/service/contract/sites";
import { createSiteAccess } from "@/service/site-access";
import { registerDraftCleanup } from "@/service/draft-cleanup";
import { createStorageInit } from "@/service/storage-init";
import { onBackendConfig } from "@/service/backend-config";
import { createBackendFactory } from "@/service/backend-factory";
import { TrackerService } from "@/service/tracker-service";
import { startWorker } from "@/service/worker";

function defaultSheetsClient(): SheetsClient {
  return new SheetsClient({ token: getToken, dropToken });
}

export default defineBackground(() => {
  const ready = createStorageInit();
  const backends = createBackendFactory({
    providers: [
      googleSheetsProvider(defaultSheetsClient()),
      excelProvider(indexedDbHandles()),
    ],
  });
  const service = new TrackerService({ backends, now: Date.now });
  const grants = browserSiteGrants();
  const siteAccess = createSiteAccess({
    grants,
    sites: { read: readSites, write: writeSites },
    siteOn: { write: writeSiteOn },
    queueSetting: (key, value) =>
      service.write({ type: "setSetting", key, value }),
  });
  browser.runtime.onInstalled.addListener((details) => {
    // startWorker already syncs site scripts once storage is protected.
    onInstalled(details);
  });
  registerDraftCleanup({
    tabRemoved: browser.tabs.onRemoved,
    startup: browser.runtime.onStartup,
  });
  const openOptions = () => openAppPage("settings");
  startWorker({
    invalidate: backends.invalidate,
    service,
    openOptions,
    openBoard: () => openAppPage("board"),
    ready,
    siteAccess,
    grants,
    onSnapshot,
    onConfigChanged: onBackendConfig,
    onOnline: (cb) => self.addEventListener("online", cb),
  });
});
