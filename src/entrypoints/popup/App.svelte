<script lang="ts">
  import { browser } from "wxt/browser";
  import { callRpc } from "../../service/rpc";
  import { dropDraft, readDraft, writeDraft } from "../../service/drafts";
  import { onSnapshot, readSnapshot } from "../../service/snapshot";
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
    openOptions: async (onboarding) => {
      if (onboarding)
        await browser.tabs.create({
          url: browser.runtime.getURL("/options.html?onboarding=1"),
        });
      else await browser.runtime.openOptionsPage();
    },
    openSheet: async (sheetId) => {
      await browser.tabs.create({
        url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit`,
      });
    },
    close: () => window.close(),
  };
</script>

<Popup {services} />
