<!-- excel PRD §4.2: a new file or one already in use. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { notHereText } from "@/ui/shared/file/file-notice";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if ctl.missingName !== null}
  <p>{notHereText(ctl.missingName)}</p>
{:else if ctl.connected}
  <p>
    This changes the tracker on every computer that uses this Chrome profile.
  </p>
{/if}
<div class="choices">
  <button
    type="button"
    class="choice"
    aria-labelledby="choice-new-title"
    aria-describedby="choice-new-desc"
    disabled={ctl.picking}
    onclick={ctl.chooseNew}
  >
    <span class="title" id="choice-new-title">Create a new tracker</span>
    <span class="desc" id="choice-new-desc">
      A new Excel file, set up and ready. Name and place come next.
    </span>
  </button>
  <button
    type="button"
    class="choice"
    aria-labelledby="choice-existing-title"
    aria-describedby="choice-existing-desc"
    disabled={ctl.picking}
    onclick={ctl.excel.chooseExisting}
  >
    <span class="title" id="choice-existing-title">
      Open an existing tracker
    </span>
    <span class="desc" id="choice-existing-desc">
      Pick an Excel file you already use.
    </span>
  </button>
</div>
<p>
  <strong>
    Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made in
    both at the same time can be lost.
  </strong>
</p>
<div class="actions">
  <button type="button" onclick={ctl.back}>Back</button>
  {#if ctl.canCancel}
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  {/if}
</div>
