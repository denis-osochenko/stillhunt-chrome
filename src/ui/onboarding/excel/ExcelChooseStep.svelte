<!-- Excel storage PRD §4.2: create a file or open one. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import ChoiceCard from "./ChoiceCard.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if ctl.current?.elsewhere}
  <p role="status">
    Your tracker is the Excel file “{ctl.current.name}”. Open it on this
    computer.
  </p>
{/if}
<div class="choices">
  <ChoiceCard
    id="excel-new"
    title="Create a new tracker"
    disabled={ctl.picking}
    onclick={ctl.excel.createForm}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M14.5 13v7M11 16.5h7" />
    {/snippet}
    A new Excel file, set up and ready. Name and place come next.
  </ChoiceCard>
  <ChoiceCard
    id="excel-existing"
    title="Open an existing tracker"
    disabled={ctl.picking}
    onclick={ctl.excel.openExisting}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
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
</div>

<style>
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }
</style>
