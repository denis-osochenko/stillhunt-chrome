<!-- Excel storage PRD §4.1, §6: where the tracker lives. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import ChoiceCard from "./ChoiceCard.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const supported = $derived(ctl.excel.supported);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p>Either way it's yours: a normal spreadsheet you can open, edit and keep.</p>
{#if ctl.current}
  <p class="muted">
    Your current tracker stays where it is. To bring its jobs along, open a copy
    of it as an existing tracker.
  </p>
  <details class="muted">
    <summary>How to move a Google Sheet to Excel</summary>
    <p>
      In Google Sheets choose File &gt; Download &gt; Microsoft Excel (.xlsx),
      save it where you want to keep it, then open it here.
    </p>
  </details>
  <p class="muted">
    This changes the tracker on every computer that uses this Chrome profile.
  </p>
{/if}
<div class="choices">
  <ChoiceCard
    id="storage-excel"
    title="Excel file"
    tag={supported ? "Recommended" : undefined}
    disabled={!supported}
    onclick={ctl.excel.choose}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M10.5 14h8v8h-8zM10.5 18h8M14.5 14v8" />
    {/snippet}
    {#if supported}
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
    tag={supported ? undefined : "Recommended"}
    onclick={ctl.chooseSheets}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
    {/snippet}
    <span>
      A sheet in your Google Drive. Nothing to install, and it opens on any
      device. Changes take a moment, and Google limits how many you can make per
      minute.
    </span>
    <span>Needs a Google sign-in.</span>
  </ChoiceCard>
</div>
<p class="muted">You can switch later in Settings.</p>
{#if ctl.canCancel}
  <div class="actions">
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}

<style>
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }
</style>
