<!-- Takes the place of Account for an Excel tracker: there is no account, only a file to forget (excel PRD §6). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";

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

  async function disconnect() {
    busy = true;
    problem = "";
    try {
      onDisconnected?.(await rpc("tracker.disconnect", undefined));
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }
</script>

<Section title="Disconnect">
  <div class="stack">
    <button
      class="danger"
      disabled={busy || disabled}
      aria-describedby="disconnect-note"
      onclick={disconnect}
    >
      Disconnect
    </button>
    <p id="disconnect-note" class="muted">
      {PRODUCT_NAME} forgets this file. The file itself is not changed.
    </p>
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
  .stack p {
    margin: 0;
  }
</style>
