<script lang="ts">
  import { browser } from "wxt/browser";
  import { callRpc } from "../../service/rpc";
  import { dropDraft, readDraft, writeDraft } from "../../service/drafts";
  import { onSnapshot, readSnapshot } from "../../service/snapshot";
  import { openAppPage } from "../../platform/app-page";
  import Popup from "../../ui/popup/Popup.svelte";
  import type { PopupServices } from "../../ui/popup/services";

  const services: PopupServices = {
    rpc: callRpc,
    snapshots: { read: readSnapshot, subscribe: onSnapshot },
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
    openBoard: () => openAppPage("board"),
    openSheet: async (sheetId) => {
      await browser.tabs.create({
        url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit`,
      });
    },
    close: () => window.close(),
  };
</script>

<Popup {services} />
