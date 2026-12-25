<!-- excel PRD §4.1: where the tracker lives; a switch adds the text of §6. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const excel = $derived(ctl.canPick);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="muted">
  Either way it's yours: a normal spreadsheet you can open, edit and keep.
</p>
{#if ctl.connected}
  <p>
    Your current tracker stays where it is. To bring its jobs along, open a copy
    of it as an existing tracker.
  </p>
  <details>
    <summary>How to move a Google Sheet to Excel</summary>
    <p>
      In Google Sheets choose File &gt; Download &gt; Microsoft Excel (.xlsx),
      save it where you want to keep it, then open it here.
    </p>
  </details>
{/if}
<div class="choices">
  <button
    type="button"
    class="choice"
    disabled={!excel}
    onclick={ctl.chooseExcel}
  >
    <span class="title">Excel file</span>
    {#if excel}
      <span class="tag">Recommended</span>
      <span class="desc">
        A file on your computer. Changes save almost instantly, with no limits
        and no Google sign-in.
      </span>
      <span class="desc">
        Backup and sync are up to you: keep it in a folder your cloud storage
        syncs, such as Google Drive, OneDrive or Dropbox.
      </span>
    {:else}
      <span class="desc">
        This browser doesn't let {PRODUCT_NAME} open files. Use Google Sheets, or
        Google Chrome.
      </span>
    {/if}
  </button>
  <button type="button" class="choice" onclick={ctl.chooseGoogle}>
    <span class="title">Google Sheets</span>
    {#if !excel}<span class="tag">Recommended</span>{/if}
    <span class="desc">
      A sheet in your Google Drive. Nothing to install, and it opens on any
      device. Changes take a moment, and Google limits how many you can make per
      minute.
    </span>
    <span class="desc">Needs a Google sign-in.</span>
  </button>
</div>
<p class="muted">You can switch later in Settings.</p>
{#if ctl.canCancel}
  <div class="actions">
    <button type="button" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}

<style>
  .tag {
    padding: 0 var(--sh-space-2);
    border: 1px solid var(--sh-heading);
    border-radius: var(--sh-radius-sm);
    font-size: var(--sh-text-xs);
    color: var(--sh-heading);
  }
</style>
