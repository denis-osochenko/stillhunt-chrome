<!-- Create a new Excel tracker or open one (excel PRD §4.2). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { notHereText } from "./problem-text";
  import ChoiceCard from "@/ui/kit/ChoiceCard.svelte";
  import { focusOnMount } from "../focus";
  import type { SetupView } from "../types";
  import type { ExcelFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: ExcelFlow } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
{#if flow.notHere !== null}
  <p role="status">{notHereText(flow.notHere)}</p>
{:else if ctl.switchingFrom}
  <p>
    This changes the tracker on every computer that uses this Chrome profile.
  </p>
{/if}
<div class="choices">
  <ChoiceCard
    id="choice-new"
    title="Create a new tracker"
    disabled={ctl.picking}
    onclick={flow.chooseNew}
  >
    {#snippet icon()}
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 3h10l5 5v17H7z" />
        <path d="M17 3v5h5" />
        <path d="M14.5 13v7M11 16.5h7" />
      </svg>
    {/snippet}
    A new Excel file, set up and ready. Name and place come next.
  </ChoiceCard>
  <ChoiceCard
    id="choice-existing"
    title="Open an existing tracker"
    disabled={ctl.picking}
    onclick={flow.pickExisting}
  >
    {#snippet icon()}
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 3h10l5 5v17H7z" />
        <path d="M17 3v5h5" />
        <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
      </svg>
    {/snippet}
    Pick an Excel file you already use.
  </ChoiceCard>
</div>
<p>
  <strong>
    Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made in
    both at the same time can be lost.
  </strong>
</p>
<div class="actions">
  <button type="button" disabled={ctl.picking} onclick={ctl.back}>Back</button>
  {#if ctl.canCancel}
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  {/if}
</div>
