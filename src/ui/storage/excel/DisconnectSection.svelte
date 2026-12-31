<!-- Takes the place of Account for an Excel tracker: there is no account, only a file to forget (excel PRD §6). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";
  import { focusOnMount } from "../focus";

  type Props = {
    /** Another button on the page is working. */
    disabled?: boolean;
    /** Gets the worker's new snapshot. */
    onDisconnected?: (s: TrackerSnapshot) => void;
  };
  let { disabled = false, onDisconnected }: Props = $props();
  const { rpc } = getServices();
  let busy = $state(false);
  let problem = $state("");

  let confirming = $state(false);

  async function disconnect(discardPending: boolean) {
    busy = true;
    problem = "";
    try {
      onDisconnected?.(await rpc("tracker.disconnect", { discardPending }));
    } catch (e) {
      if ((e as { code?: unknown }).code === "PendingWrites") confirming = true;
      else problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }
</script>

<Section title="Disconnect">
  <div class="stack">
    {#if confirming}
      <p role="status">
        Some changes are not in the file yet. If you disconnect now, they are
        lost for good.
      </p>
      <div class="actions">
        <button
          class="danger"
          disabled={busy || disabled}
          onclick={() => disconnect(true)}
        >
          Discard and disconnect
        </button>
        <button
          disabled={busy}
          {@attach focusOnMount}
          onclick={() => (confirming = false)}
        >
          Keep them
        </button>
      </div>
    {:else}
      <button
        class="danger"
        disabled={busy || disabled}
        aria-describedby="disconnect-note"
        onclick={() => disconnect(false)}
      >
        Disconnect
      </button>
      <p id="disconnect-note" class="muted">
        {PRODUCT_NAME} forgets this file. The file itself is not changed.
      </p>
    {/if}
    <p role="alert">{problem}</p>
  </div>
</Section>

<style>
  .stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-3);
  }
  .actions {
    display: flex;
    gap: var(--sh-space-2);
  }
  .stack p {
    margin: 0;
  }
</style>
