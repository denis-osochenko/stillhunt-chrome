<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { SetupView } from "../types";
  import type { GoogleFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: GoogleFlow } = $props();
  const promises = [
    `${PRODUCT_NAME} opens only the spreadsheets it creates or you pick.`,
    "It never reads your email, contacts or other files.",
  ];
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p class="lead">
  Your job tracker is a Google Sheet in your own Drive. Nothing is stored
  anywhere else.
</p>
<ul class="promises">
  {#each promises as promise (promise)}
    <li>
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="var(--sh-moss)"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <span>{promise}</span>
    </li>
  {/each}
</ul>
<div class="actions">
  <button class="primary" disabled={flow.signingIn} onclick={flow.signIn}>
    Sign in with Google
  </button>
  <button disabled={flow.signingIn} onclick={ctl.back}>Back</button>
  {#if ctl.canCancel}<button onclick={ctl.cancel}>Cancel</button>{/if}
</div>

<style>
  .promises {
    margin: 0;
    padding: var(--sh-space-4) 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    border-top: 1px solid var(--sh-line);
    border-bottom: 1px solid var(--sh-line);
  }

  .promises li {
    display: flex;
    gap: var(--sh-space-3);
    align-items: center;
  }

  .promises svg {
    flex: none;
  }
</style>
