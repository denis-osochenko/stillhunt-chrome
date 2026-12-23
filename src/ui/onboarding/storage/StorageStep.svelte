<!-- Excel PRD §4.1: where the tracker lives. The first step; nothing is created here. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  // Read once: the browser does not change while the page is open.
  // svelte-ignore state_referenced_locally
  const files = ctl.filesSupported;
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p>Either way it's yours: a normal spreadsheet you can open, edit and keep.</p>
{#if ctl.switching}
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
    aria-labelledby="storage-excel"
    aria-describedby="storage-excel-desc"
    disabled={!files}
    onclick={() => void ctl.chooseStorage("excel")}
  >
    <span class="head">
      <span class="title" id="storage-excel">Excel file</span>
      {#if files}<span class="tag" aria-hidden="true">Recommended</span>{/if}
    </span>
    <span class="desc" id="storage-excel-desc">
      {#if files}
        <span>
          A file on your computer. Changes save almost instantly, with no limits
          and no Google sign-in.
        </span>
        <span>
          Backup and sync are up to you: keep it in a folder your cloud storage
          syncs, such as Google Drive, OneDrive or Dropbox.
        </span>
        <span class="sr-only">Recommended.</span>
      {:else}
        This browser doesn't let {PRODUCT_NAME} open files. Use Google Sheets, or
        Google Chrome.
      {/if}
    </span>
  </button>
  <button
    type="button"
    class="choice"
    aria-labelledby="storage-sheets"
    aria-describedby="storage-sheets-desc"
    onclick={() => void ctl.chooseStorage("google-sheets")}
  >
    <span class="head">
      <span class="title" id="storage-sheets">Google Sheets</span>
      {#if !files}<span class="tag" aria-hidden="true">Recommended</span>{/if}
    </span>
    <span class="desc" id="storage-sheets-desc">
      <span>
        A sheet in your Google Drive. Nothing to install, and it opens on any
        device. Changes take a moment, and Google limits how many you can make
        per minute.
      </span>
      <span>Needs a Google sign-in.</span>
      {#if !files}<span class="sr-only">Recommended.</span>{/if}
    </span>
  </button>
</div>
<p class="muted">You can switch later in Settings.</p>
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

  .choice {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: var(--sh-space-3);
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
    justify-content: space-between;
    gap: var(--sh-space-2);
    width: 100%;
  }

  .title {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .tag {
    font-size: var(--sh-text-xs);
    border: 1px solid var(--sh-moss);
    border-radius: var(--sh-radius-pill);
    padding: 0 var(--sh-space-2);
    color: var(--sh-heading);
  }

  .desc {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
</style>
