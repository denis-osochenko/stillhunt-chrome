<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { wordsFor } from "@/ui/storage/words";
  import { focusOnMount } from "@/ui/storage/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();

  const p = $derived(ctl.confirm?.preview);
  const additions = $derived(
    [
      p?.missingColumns.length
        ? `the columns ${p.missingColumns.join(", ")}`
        : "",
      p?.missingTabs.length ? `the tabs ${p.missingTabs.join(", ")}` : "",
    ]
      .filter((x) => x !== "")
      .join("; and "),
  );
  const rows = $derived(
    p?.dataRows === 1 ? "1 row" : `${p?.dataRows ?? 0} rows`,
  );
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
{#if p}
  <p class="muted">
    It doesn't look like a tracker yet. {PRODUCT_NAME} will add to the tab “{p.tab}”{additions
      ? `: ${additions}`
      : ""}. It has {rows}; nothing is removed, and rows are then kept sorted by
    status and date.
  </p>
{/if}
<div class="actions">
  <button class="primary" onclick={ctl.confirmOpen}>
    {wordsFor(ctl.storage).useThis}
  </button>
  <button onclick={ctl.pickAnother}>Pick another</button>
</div>
