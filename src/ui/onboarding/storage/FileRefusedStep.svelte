<!-- excel PRD §4.4: a file that can't be used, or one Chrome may not change. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const refused = $derived(ctl.step === "fileRefused");
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">
  {#if refused}
    {ctl.file?.refusal}
  {:else}
    {PRODUCT_NAME} needs to change this file to keep your tracker.
  {/if}
</p>
<div class="actions">
  {#if !refused}
    <button type="button" class="primary" onclick={ctl.excel.useFile}>
      Try again
    </button>
  {/if}
  <button
    type="button"
    class={refused ? "primary" : ""}
    disabled={ctl.picking}
    onclick={ctl.excel.chooseExisting}
  >
    Pick another
  </button>
  <button type="button" onclick={ctl.back}>Back</button>
</div>
