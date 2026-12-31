<script lang="ts">
  import { focusOnMount } from "@/ui/storage/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p role="status">Working…</p>
