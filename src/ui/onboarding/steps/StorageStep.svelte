<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const excelOk = $derived(ctl.excelSupported);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p>Either way it's yours: a normal spreadsheet you can open, edit and keep.</p>
{#if ctl.switching}
  <div class="switch">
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
<div class="choices">
  <button
    type="button"
    class="choice"
    aria-labelledby="storage-excel-title"
    aria-describedby="storage-excel-desc"
    disabled={!excelOk}
    onclick={ctl.chooseExcel}
  >
    <span class="head">
      <span class="title" id="storage-excel-title">Excel file</span>
      {#if excelOk}<span class="tag">Recommended</span>{/if}
    </span>
    <span class="desc" id="storage-excel-desc">
      {#if excelOk}
        A file on your computer. Changes save almost instantly, with no limits
        and no Google sign-in. Backup and sync are up to you: keep it in a
        folder your cloud storage syncs, such as Google Drive, OneDrive or
        Dropbox.
      {:else}
        This browser doesn't let {PRODUCT_NAME} open files. Use Google Sheets, or
        Google Chrome.
      {/if}
    </span>
  </button>
  <button
    type="button"
    class="choice"
    aria-labelledby="storage-google-title"
    aria-describedby="storage-google-desc"
    onclick={ctl.chooseGoogle}
  >
    <span class="head">
      <span class="title" id="storage-google-title">Google Sheets</span>
      {#if !excelOk}<span class="tag">Recommended</span>{/if}
    </span>
    <span class="desc" id="storage-google-desc">
      A sheet in your Google Drive. Nothing to install, and it opens on any
      device. Changes take a moment, and Google limits how many you can make per
      minute. Needs a Google sign-in.
    </span>
  </button>
</div>
{#if !ctl.switching}
  <p class="muted">You can switch later in Settings.</p>
{/if}
{#if ctl.canCancel}
  <div class="actions">
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}

<style>
  .switch {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
  }

  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  .choice {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-2);
    padding: var(--sh-space-5);
    min-height: 0;
    border-radius: var(--sh-radius-lg);
    text-align: left;
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading);
    background: var(--sh-surface);
  }

  .choice:hover:not(:disabled) {
    background: var(--sh-surface);
    border-color: var(--sh-heading);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-2);
  }

  .title {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .tag {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }

  .desc {
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
</style>
