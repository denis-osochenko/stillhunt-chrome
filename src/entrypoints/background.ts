import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { SheetsClient } from "@/backends/google-sheets/client";
import { excelFileProvider } from "@/backends/excel-file/provider";
import { openAppPage } from "@/platform/app-page";
import { dropToken, getToken } from "@/platform/auth";
import { registeredFile, removeRegisteredFile } from "@/platform/file-handles";
import { onInstalled } from "@/platform/install";
import { browserSiteGrants } from "@/platform/site-grants";
import { onSnapshot } from "@/service/contract/snapshot";
import { readSites, writeSiteOn, writeSites } from "@/service/contract/sites";
import { createSiteAccess } from "@/service/site-access";
import { registerDraftCleanup } from "@/service/draft-cleanup";
import { createStorageInit } from "@/service/storage-init";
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
      // PRD §5: the Excel tracker is the picked file; the registry holds its handle.
      excelFileProvider({
        get: registeredFile,
        remove: removeRegisteredFile,
      }),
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
  const openBoard = () => openAppPage("board");
  startWorker({
    invalidate: backends.invalidate,
    service,
    openOptions,
    openBoard,
    ready,
    siteAccess,
    grants,
    onSnapshot,
    onOnline: (cb) => self.addEventListener("online", cb),
  });
});
