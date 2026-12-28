<!-- Set-up starts here: where the tracker lives (excel PRD §4.1, §6). Nothing is created and Google is not asked. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import ChoiceCard from "@/ui/kit/ChoiceCard.svelte";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const RECOMMENDED = "Recommended";
  const excel = $derived(ctl.excel.supported);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="lead">
  Either way it's yours: a normal spreadsheet you can open, edit and keep.
</p>
{#if ctl.switchingFrom}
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
  <ChoiceCard
    id="storage-excel"
    title="Excel file"
    tag={excel ? RECOMMENDED : undefined}
    disabled={!excel}
    onclick={ctl.chooseExcel}
  >
    {#if excel}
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
    id="storage-google"
    title="Google Sheets"
    tag={excel ? undefined : RECOMMENDED}
    onclick={ctl.chooseGoogle}
  >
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
  <div>
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}
