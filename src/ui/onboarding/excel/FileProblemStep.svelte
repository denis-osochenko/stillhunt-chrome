<!-- excel-storage PRD §4.4: the picked file can't be used, or Chrome may not change it. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const refused = $derived(ctl.fileProblem?.message ?? null);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">
  {refused ?? `${PRODUCT_NAME} needs to change this file to keep your tracker.`}
</p>
<div class="actions">
  {#if refused === null}
    <button class="primary" onclick={ctl.askAgain}>Try again</button>
  {/if}
  <button
    class:primary={refused !== null}
    disabled={ctl.picking}
    onclick={ctl.pickAnother}
  >
    Pick another
  </button>
  <button disabled={ctl.picking} onclick={ctl.back}>Back</button>
</div>
