<!-- excel PRD §4.1: where the tracker lives. Nothing is created here. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import SwitchNotes from "../excel/SwitchNotes.svelte";
  import ChoiceCard from "./ChoiceCard.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const files = $derived(ctl.filesAvailable);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p>Either way it's yours: a normal spreadsheet you can open, edit and keep.</p>
<div class="choices">
  <ChoiceCard
    id="storage-excel"
    title="Excel file"
    tag={files ? "Recommended" : undefined}
    disabled={!files}
    onclick={() => void ctl.chooseStorage("excel")}
  >
    {#if files}
      A file on your computer. Changes save almost instantly, with no limits and
      no Google sign-in. Backup and sync are up to you: keep it in a folder your
      cloud storage syncs, such as Google Drive, OneDrive or Dropbox.
    {:else}
      This browser doesn't let {PRODUCT_NAME} open files. Use Google Sheets, or Google
      Chrome.
    {/if}
  </ChoiceCard>
  <ChoiceCard
    id="storage-google"
    title="Google Sheets"
    tag={files ? undefined : "Recommended"}
    onclick={() => void ctl.chooseStorage("google-sheets")}
  >
    A sheet in your Google Drive. Nothing to install, and it opens on any
    device. Changes take a moment, and Google limits how many you can make per
    minute. Needs a Google sign-in.
  </ChoiceCard>
</div>
<p class="muted">You can switch later in Settings.</p>
{#if ctl.connected}
  <SwitchNotes />
{/if}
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
