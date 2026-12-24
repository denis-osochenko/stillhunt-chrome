<!-- Excel PRD §6: stands in for Account when the tracker is an Excel file; there is nothing to sign out of. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";

  type Props = {
    /** The tracker was disconnected; gets the worker's new snapshot. */
    onDisconnected?: (s: TrackerSnapshot) => void;
  };
  let { onDisconnected }: Props = $props();
  const { rpc } = getServices();
  let busy = $state(false);
  let problem = $state("");

  async function disconnect() {
    busy = true;
    problem = "";
    try {
      const snapshot = await rpc("tracker.disconnect", undefined);
      onDisconnected?.(snapshot);
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }
</script>

<Section
  title="Disconnect"
  description="Stop using this tracker. Access to job sites is given back too."
>
  <div class="stack">
    <button
      class="danger"
      disabled={busy}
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
