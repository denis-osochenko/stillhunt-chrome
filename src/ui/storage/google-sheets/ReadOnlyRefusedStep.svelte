<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { SetupView } from "../types";
  import type { GoogleFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: GoogleFlow } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p class="muted">
  “{flow.readOnly?.file.name ?? ""}” is view-only and has no Company and Title
  columns, so {PRODUCT_NAME} can't use it. Ask the owner for edit access, or pick
  another spreadsheet.
</p>
<div class="actions">
  <button class="primary" disabled={ctl.picking} onclick={ctl.pickAnother}>
    Pick another
  </button>
  <button onclick={ctl.back}>Back</button>
</div>
