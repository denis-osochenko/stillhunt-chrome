<script lang="ts">
  import { browser } from "wxt/browser";
  import { REPO_URL, SITE_URL } from "@/config";
  import { getToken, signOut } from "@/platform/auth";
  import { pickWorkbook, saveWorkbook } from "@/platform/file-picker";
  import { registerFile, requestRegistered } from "@/platform/file-handles";
  import { pickFolder, pickSpreadsheet } from "@/platform/picker-client";
  import { callRpc } from "@/service/contract/tracker-rpc";
  import {
    onSiteHealths,
    readSiteHealths,
  } from "@/service/contract/site-health";
  import { onSnapshot, readSnapshot } from "@/service/contract/snapshot";
  import AppShell from "@/ui/app/App.svelte";
  import { clearOnboardingFlag } from "@/ui/onboarding/flag";
  import { browserSiteServices } from "@/ui/shared/site-access";
  import type { Services } from "@/ui/shared/services";

  const services: Services = {
    rpc: callRpc,
    auth: { getToken, signOut },
    pick: { spreadsheet: pickSpreadsheet, folder: pickFolder },
    files: {
      open: pickWorkbook,
      save: saveWorkbook,
      register: (handle) => registerFile(handle, handle.name),
      requestAccess: requestRegistered,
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
