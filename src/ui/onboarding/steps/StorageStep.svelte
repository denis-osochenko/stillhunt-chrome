<!-- Excel PRD §4.1: where the tracker lives. Nothing is created here. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="muted">
  Either way it's yours: a normal spreadsheet you can open, edit and keep.
</p>
{#if ctl.switching}
  <p>
    Your current tracker stays where it is. To bring its jobs along, open a copy
    of it as an existing tracker.
  </p>
  <details class="muted">
    <summary>How to move a Google Sheet to Excel</summary>
    <p>
      In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it
      where you want to keep it, then open it here.
    </p>
  </details>
{/if}
<div class="cards">
  <button
    type="button"
    class="card"
    aria-labelledby="storage-excel"
    aria-describedby="storage-excel-desc"
    disabled={!ctl.excelSupported}
    onclick={ctl.chooseExcel}
  >
    <span class="title" id="storage-excel">Excel file</span>
    <span class="desc" id="storage-excel-desc">
      {#if ctl.excelSupported}
        <span class="tag">Recommended</span>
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
    </span>
  </button>
  <button
    type="button"
    class="card"
    aria-labelledby="storage-google"
    aria-describedby="storage-google-desc"
    onclick={ctl.chooseGoogle}
  >
    <span class="title" id="storage-google">Google Sheets</span>
    <span class="desc" id="storage-google-desc">
      {#if !ctl.excelSupported}<span class="tag">Recommended</span>{/if}
      <span>
        A sheet in your Google Drive. Nothing to install, and it opens on any
        device. Changes take a moment, and Google limits how many you can make
        per minute.
      </span>
      <span>Needs a Google sign-in.</span>
    </span>
  </button>
</div>
<p class="muted">You can switch later in Settings.</p>
{#if ctl.canCancel}
  <div class="actions">
    <button type="button" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}

<style>
  /* Side by side when there is room, stacked when narrow. */
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  .card {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: var(--sh-space-2);
    padding: var(--sh-space-5);
    border-radius: var(--sh-radius-lg);
    text-align: left;
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading);
    background: var(--sh-surface);
  }

  .card:hover:not(:disabled) {
    background: var(--sh-surface);
    border-color: var(--sh-heading);
  }

  .title {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .desc {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }

  .tag {
    padding: 0 var(--sh-space-2);
    border-radius: var(--sh-radius-pill);
    background: var(--sh-hover);
    color: var(--sh-heading);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
  }
</style>
