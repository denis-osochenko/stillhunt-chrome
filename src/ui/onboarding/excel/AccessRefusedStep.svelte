<!-- Excel storage PRD §4.4: Chrome did not give permission to change the picked file. -->
<script lang="ts">
  import { focusOnMount } from "../focus";
  import { NEEDS_CHANGE } from "./excel-copy";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">{NEEDS_CHANGE}</p>
<div class="actions">
  <button class="primary" disabled={ctl.picking} onclick={ctl.excel.allow}>
    Try again
  </button>
  <button disabled={ctl.picking} onclick={ctl.excel.openExisting}>
    Pick another
  </button>
  <button disabled={ctl.picking} onclick={ctl.back}>Back</button>
</div>
