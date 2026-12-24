<!-- The Tracker section for an Excel tracker (Excel PRD §6, §7, §8.1). -->
<script lang="ts">
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import FileNotes from "@/ui/file/FileNotes.svelte";
  import FileNotice from "@/ui/file/FileNotice.svelte";
  import Section from "@/ui/kit/Section.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";
  import CloseButton from "./CloseButton.svelte";
  import { trackingSummary } from "./sections/tracker-stats";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Re-enters onboarding at the storage choice. */
    onSwitch: () => void;
    /** Leaves Settings for the board. */
    onClose?: () => void;
  };
  let { snapshot, onSwitch, onClose }: Props = $props();
  const { rpc } = getServices();

  let refreshing = $state(false);
  let problem = $state("");
  const summary = $derived(trackingSummary(snapshot.rows));
  const name = $derived(snapshot.source?.name ?? "");

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    problem = "";
    try {
      await rpc("tracker.refresh", undefined);
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      refreshing = false;
    }
  }
</script>

<Section
  title="Tracker"
  description="The Excel file your jobs are kept in."
  id="section-storage"
>
  {#snippet aside()}
    {#if onClose}<CloseButton onclick={onClose} />{/if}
  {/snippet}
  <div class="stack">
    <FileNotice {snapshot} onsetup={onSwitch} />
    <div class="names">
      <span class="name" title={name}>
        <strong>{name}</strong> · Excel file
      </span>
      <span class="muted">
        On your computer, in the folder where you saved it.
      </span>
      {#if summary}<span class="muted">{summary}</span>{/if}
    </div>
    <p>
      Backup and sync are up to you. Keep the file in a folder your cloud
      storage syncs.
    </p>
    <FileNotes />
    <p role="alert">{problem}</p>
    <div class="actions">
      <button disabled={refreshing} onclick={refresh}>Refresh</button>
      <button onclick={onSwitch}>Switch tracker</button>
    </div>
  </div>
</Section>

<style>
  /* Space sits above each filled child, so the empty live region leaves no gap. */
  .stack > :global(:not(:first-child, :empty)) {
    margin-top: var(--sh-space-4);
  }
  .stack > p {
    margin-bottom: 0;
  }
  .names {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    min-width: 0;
  }
  .name {
    font-size: var(--sh-text-md);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
