<script lang="ts">
  import { browser } from "wxt/browser";
  import { REPO_URL, SITE_URL } from "@/config";
  import { getToken, signOut } from "@/platform/auth";
  import { pickFolder, pickSpreadsheet } from "@/platform/picker-client";
  import { STORAGE_KEYS, watchKey } from "@/platform/storage";
  import { callRpc } from "@/service/contract/tracker-rpc";
  import {
    onSiteHealths,
    readSiteHealths,
  } from "@/service/contract/site-health";
  import { onSnapshot, readSnapshot } from "@/service/contract/snapshot";
  import AppShell from "@/ui/app/App.svelte";
  import { browserFileServices } from "@/ui/storage/excel/services";
  import { clearOnboardingFlag } from "@/ui/onboarding/flag";
  import { browserSiteServices } from "@/ui/shared/site-access";
  import type { Services } from "@/ui/shared/services";

  const services: Services = {
    rpc: callRpc,
    auth: { getToken, signOut },
    pick: { spreadsheet: pickSpreadsheet, folder: pickFolder },
    files: browserFileServices(),
    connection: {
      subscribe: (cb) => watchKey("sync", STORAGE_KEYS.backend, cb),
    },
    snapshots: { read: readSnapshot, subscribe: onSnapshot },
    health: { read: readSiteHealths, subscribe: onSiteHealths },
    sites: browserSiteServices(),
    about: {
      version: browser.runtime.getManifest().version,
      privacyUrl: `${SITE_URL}privacy.html`,
      issuesUrl: `${REPO_URL}/issues`,
    },
  };

  const clearFlag = () => clearOnboardingFlag(location, history);
</script>

<AppShell
  {services}
  forceOnboarding={new URLSearchParams(location.search).get("onboarding") ===
    "1"}
  onOnboardingFinished={clearFlag}
/>
