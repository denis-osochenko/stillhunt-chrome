<!-- Excel PRD §4.1: where the tracker lives. Creates nothing; also the start of a switch (§6). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import ChoiceCard from "@/ui/kit/ChoiceCard.svelte";
  import { focusOnMount } from "../shared/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const RECOMMENDED = "Recommended";
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p>Either way it's yours: a normal spreadsheet you can open, edit and keep.</p>
<div class="choices">
  <ChoiceCard
    id="storage-excel"
    title="Excel file"
    tag={ctl.canUseFiles ? RECOMMENDED : undefined}
    disabled={!ctl.canUseFiles}
    onclick={() => ctl.chooseStorage("excel")}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M11 14l6 7M17 14l-6 7" />
    {/snippet}
    {#if ctl.canUseFiles}
      <span>
        A file on your computer. Changes save almost instantly, with no limits
        and no Google sign-in.
      </span>
      <span>
        Backup and sync are up to you: keep it in a folder your cloud storage
        syncs, such as Google Drive, OneDrive or Dropbox.
      </span>
    {:else}
      <span>
        This browser doesn't let {PRODUCT_NAME} open files. Use Google Sheets, or
        Google Chrome.
      </span>
    {/if}
  </ChoiceCard>
  <ChoiceCard
    id="storage-sheets"
    title="Google Sheets"
    tag={ctl.canUseFiles ? undefined : RECOMMENDED}
    onclick={() => ctl.chooseStorage("google-sheets")}
  >
    {#snippet icon()}
      <path d="M5 6h18v16H5z" />
      <path d="M5 11h18M5 16.5h18M11 11v11" />
    {/snippet}
    <span>
      A sheet in your Google Drive. Nothing to install, and it opens on any
      device. Changes take a moment, and Google limits how many you can make per
      minute.
    </span>
    <span>Needs a Google sign-in.</span>
  </ChoiceCard>
</div>
{#if ctl.switching}
  <p>
    Your current tracker stays where it is. To bring its jobs along, open a copy
    of it as an existing tracker.
  </p>
  <details>
    <summary>How to move a Google Sheet to Excel</summary>
    <p>
      In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it
      where you want to keep it, then open it here.
    </p>
  </details>
{:else}
  <p class="muted">You can switch later in Settings.</p>
{/if}
{#if ctl.canCancel}
  <div>
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}

<style>
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  details p {
    margin-top: var(--sh-space-2);
  }
</style>
