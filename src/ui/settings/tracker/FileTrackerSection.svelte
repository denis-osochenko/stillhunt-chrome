<!-- excel-storage PRD §6: the Tracker section of an Excel file: name, state, advice, Refresh and Switch. -->
<script lang="ts">
  import CloseButton from "@/ui/kit/CloseButton.svelte";
  import Notice from "@/ui/kit/Notice.svelte";
  import Section from "@/ui/kit/Section.svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { describeError } from "@/ui/shared/error-text";
  import { createFileAccess } from "@/ui/shared/files/access.svelte";
  import FileNotes from "@/ui/shared/files/FileNotes.svelte";
  import { BACKUP_NOTE } from "@/ui/shared/files/notes";
  import { ACCESS_ADVICE, fileState } from "@/ui/shared/files/state";
  import { getServices } from "@/ui/shared/services";
  import { trackingSummary } from "./tracker-stats";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Re-enters set-up at the storage choice. */
    onSwitch: () => void;
    /** True while Refresh runs; lets the page hold back Disconnect. */
    working?: boolean;
    onClose?: () => void;
  };
  let {
    snapshot,
    onSwitch,
    working = $bindable(false),
    onClose,
  }: Props = $props();
  const services = getServices();
  const access = createFileAccess(services);

  let problem = $state("");
  const file = $derived(fileState(snapshot));
  const name = $derived(snapshot.source?.name ?? "");
  const summary = $derived(trackingSummary(snapshot.rows));

  async function refresh() {
    if (working) return;
    working = true;
    problem = "";
    try {
      await services.rpc("tracker.refresh", undefined);
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      working = false;
    }
  }
</script>

<Section
  title="Tracker"
  description="The Excel file your jobs are kept in."
  id="section-storage"
>
  {#snippet aside()}
    {#if onClose}
      <CloseButton label="Close settings" onclick={onClose} />
    {/if}
  {/snippet}
  <div class="stack" class:closable={onClose !== undefined}>
    {#if file}
      <Notice title="Can't edit this tracker now" role="alert">
        <p>
          {file.text}
          {#if access.question}{ACCESS_ADVICE}{/if}
        </p>
        <div class="actions">
          {#if file.kind === "access"}
            <button
              class="primary"
              onclick={() => void access.allow(snapshot.source?.id ?? "")}
            >
              Allow
            </button>
          {:else}
            <button class="primary" onclick={onSwitch}>Set up again</button>
          {/if}
        </div>
      </Notice>
    {/if}
    <div class="source">
      <p class="name" title={name}>
        <strong>{name}</strong> <span>· Excel file</span>
      </p>
      <p class="muted">
        On your computer, in the folder where you saved it.
        {#if summary}{summary}{/if}
      </p>
    </div>
    <div class="notes">
      <p>{BACKUP_NOTE}</p>
      <FileNotes />
    </div>
    <p role="alert">{problem}</p>
    <div class="actions">
      <button disabled={working} onclick={refresh}>Refresh</button>
      <button onclick={onSwitch}>Switch tracker</button>
    </div>
  </div>
</Section>

<style>
  /* Space sits above each filled child, so the empty live region leaves no gap. */
  .stack > :global(:not(:first-child, :empty)) {
    margin-top: var(--sh-space-4);
  }
  /* Whatever comes first stays clear of the X in the corner. */
  .closable > :global(:first-child) {
    margin-right: var(--sh-space-7);
  }
  .stack :global(p) {
    margin-bottom: 0;
  }
  .source p {
    margin: 0;
  }
  .name {
    display: flex;
    gap: var(--sh-space-1);
    font-size: var(--sh-text-md);
    white-space: nowrap;
  }
  .name strong {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .notes {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
  .notes p {
    margin: 0;
  }
</style>
