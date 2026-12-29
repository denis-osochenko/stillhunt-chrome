<!-- The first screen: where the tracker lives (Excel storage PRD §4.1, §6). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p>Either way it's yours: a normal spreadsheet you can open, edit and keep.</p>
{#if ctl.switching}
  <div class="switching">
    <p>
      Your current tracker stays where it is. To bring its jobs along, open a
      copy of it as an existing tracker.
    </p>
    <details>
      <summary>How to move a Google Sheet to Excel</summary>
      <p>
        In Google Sheets choose File &gt; Download &gt; Microsoft Excel (.xlsx),
        save it where you want to keep it, then open it here.
      </p>
    </details>
  </div>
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
    <span class="body" id="storage-excel-desc">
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
    <span class="body" id="storage-google-desc">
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
  .switching {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }

  .switching p {
    margin: 0;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  .card {
    position: relative;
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

  .body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }

  /* On the title's line, though it reads as part of the description. */
  .tag {
    position: absolute;
    top: var(--sh-space-5);
    right: var(--sh-space-4);
    padding: 0 var(--sh-space-2);
    border: 1px solid var(--sh-heading);
    border-radius: var(--sh-radius-pill);
    color: var(--sh-heading);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
  }
</style>
