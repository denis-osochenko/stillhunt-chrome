<!-- A file that cannot become the tracker: Chrome gave no access, or the file itself (excel PRD §4.4). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { SetupView } from "../types";
  import type { ExcelFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: ExcelFlow } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
{#if ctl.step === "excelAccess"}
  <p role="alert">
    {PRODUCT_NAME} needs to change this file to keep your tracker.
  </p>
{:else}
  <p role="alert">{flow.refused}</p>
{/if}
<div class="actions">
  {#if ctl.step === "excelAccess"}
    <button
      class="primary"
      disabled={ctl.picking}
      onclick={flow.tryAccessAgain}
    >
      Try again
    </button>
  {/if}
  <button
    class={{ primary: ctl.step === "excelRefused" }}
    disabled={ctl.picking}
    onclick={flow.pickExisting}
  >
    Pick another
  </button>
  <button disabled={ctl.picking} onclick={ctl.back}>Back</button>
</div>
