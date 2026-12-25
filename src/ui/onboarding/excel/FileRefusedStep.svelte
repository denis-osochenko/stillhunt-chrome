<script lang="ts">
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">{ctl.refused?.message ?? ""}</p>
<div class="actions">
  {#if ctl.refused?.access}
    <button class="primary" onclick={ctl.tryAgain}>Try again</button>
    <button onclick={ctl.chooseFile}>Pick another</button>
  {:else}
    <button class="primary" onclick={ctl.chooseFile}>Pick another</button>
    <button onclick={ctl.back}>Back</button>
  {/if}
</div>
