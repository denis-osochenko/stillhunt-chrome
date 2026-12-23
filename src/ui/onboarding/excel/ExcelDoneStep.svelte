<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import Notice from "@/ui/kit/Notice.svelte";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if ctl.loadProblem}
  <Notice title={ctl.loadProblem} role="alert">
    <p>
      The file is connected. Use Set up again on the settings page to fix it.
    </p>
  </Notice>
{/if}
<p>Tracker: <strong>{ctl.result?.snapshot.source?.name ?? ""}</strong></p>
<h3>Good to know</h3>
<ul class="notes">
  <li>
    Chrome may ask for access to this file again. If it offers "Allow on every
    visit", choose it.
  </li>
  <li>
    Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made in
    both at the same time can be lost.
  </li>
  <li>
    On another computer, wait for your cloud storage to finish syncing, then
    open the same file there.
  </li>
</ul>
{#if ctl.canFinish}
  <div class="actions">
    <button type="button" class="primary" onclick={ctl.finish}>
      Open board
    </button>
  </div>
{/if}

<style>
  h3 {
    margin: 0;
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
  }

  .notes {
    margin: 0;
    padding-left: var(--sh-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
  }
</style>
