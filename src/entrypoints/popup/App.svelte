<script lang="ts">
  import { browser } from "wxt/browser";
  import { callRpc } from "@/service/contract/tracker-rpc";
  import { dropDraft, readDraft, writeDraft } from "@/service/contract/drafts";
  import { onSnapshot, readSnapshot } from "@/service/contract/snapshot";
  import { openAppPage } from "@/platform/app-page";
  import { createTrackerFiles } from "@/platform/tracker-file";
  import Popup from "@/ui/popup/Popup.svelte";
  import type { PopupServices } from "@/ui/popup/services";
  import { browserSiteServices } from "@/ui/shared/site-access";
  import { sheetUrlOf } from "@/ui/shared/sheet-url";

  const services: PopupServices = {
    rpc: callRpc,
    snapshots: { read: readSnapshot, subscribe: onSnapshot },
    files: createTrackerFiles(),
    sites: browserSiteServices(),
    activeTab: async () => {
      const [t] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      return t?.id === undefined ? null : { id: t.id, url: t.url ?? "" };
    },
    drafts: { read: readDraft, write: writeDraft, drop: dropDraft },
    // board HLD §5.3: the app page, focused or opened, on the asked view.
    openOptions: (onboarding) => openAppPage("settings", { onboarding }),
    setUpAgain: () =>
      openAppPage("settings", { onboarding: true, restart: true }),
    openBoard: () => openAppPage("board"),
    openSheet: async (sheetId) => {
      await browser.tabs.create({ url: sheetUrlOf(sheetId) });
    },
    close: () => window.close(),
  };
</script>

<Popup {services} />
