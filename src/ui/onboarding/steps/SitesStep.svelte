<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import SiteList from "@/ui/kit/SiteList.svelte";
  import { focusOnMount } from "@/ui/storage/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p>
  {PRODUCT_NAME} can mark jobs you've already dealt with right on the job site. This
  is optional: the tracker, the popup and the board work without it.
</p>
<SiteList
  variant="checkbox"
  noteOpen={false}
  on={ctl.sites.on}
  busy={ctl.sites.busy}
  onToggle={ctl.sites.toggle}
/>
<div class="actions">
  <button class="primary" onclick={ctl.continueFromSites}>Continue</button>
</div>
