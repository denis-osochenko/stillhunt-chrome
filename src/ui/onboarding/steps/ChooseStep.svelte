<script lang="ts">
  import { focusOnMount } from "../focus";
  import AccountButton from "./AccountButton.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<div class="actions">
  <button class="primary" disabled={ctl.picking} onclick={ctl.chooseNew}>
    Create a new tracker
  </button>
  <button disabled={ctl.picking} onclick={ctl.chooseExisting}>
    Choose spreadsheet
  </button>
  {#if ctl.canCancel}<button onclick={ctl.cancel}>Cancel</button>{/if}
  <AccountButton {ctl} disabled={ctl.picking} />
</div>
