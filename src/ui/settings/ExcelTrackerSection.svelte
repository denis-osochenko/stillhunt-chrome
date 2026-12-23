<!-- The Tracker section of an Excel tracker (Excel PRD §6, §7). -->
<script lang="ts">
  import { SET_UP_HASH } from "@/platform/app-page";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import ExcelNotes from "@/ui/files/ExcelNotes.svelte";
  import {
    EVERY_VISIT_HINT,
    fileState,
    problemText,
  } from "@/ui/files/file-state";
  import CloseButton from "@/ui/kit/CloseButton.svelte";
  import Notice from "@/ui/kit/Notice.svelte";
  import Section from "@/ui/kit/Section.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";
  import { trackingSummary } from "./sections/tracker-stats";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Opens set-up at the storage choice. */
    onSwitch: () => void;
    /** True while Allow or Refresh runs; lets the page hold back Disconnect. */
    working?: boolean;
    onClose?: () => void;
  };
  let {
    snapshot,
    onSwitch,
    working = $bindable(false),
    onClose,
  }: Props = $props();
  const { rpc, files } = getServices();

  const name = $derived(snapshot.source?.name ?? "");
  const standing = $derived(fileState(snapshot));
  const summary = $derived(trackingSummary(snapshot.rows));

  let refreshing = $state(false);
  /** Chrome's own question may be on screen. */
  let asking = $state(false);
  let problem = $state("");
  $effect(() => {
    working = refreshing || asking;
  });
  // The file states have their own notices; anything else shows here.
  const alertText = $derived(
    problem ||
      (standing === null && snapshot.error
        ? describeError(snapshot.error).message
        : ""),
  );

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

  /** Chrome asks for permission during the click only. */
  async function allow() {
    const id = snapshot.source?.id;
    if (id === undefined || asking) return;
    asking = true;
    problem = "";
    try {
      if (await files.allow(id)) await refresh();
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      asking = false;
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
  <div class="stack">
    {#if standing === "access"}
      <Notice title="Read-only" role="status">
        <p>
          Allow access to “{name}” to see the latest copy and make changes.
          {#if asking}{EVERY_VISIT_HINT}{/if}
        </p>
        <button class="primary" disabled={asking} onclick={allow}>Allow</button>
      </Notice>
    {:else if standing === "problem"}
      <Notice title="Read-only" role="alert">
        <p>{problemText(snapshot)}</p>
        <a href={SET_UP_HASH}>Set up again</a>
      </Notice>
    {/if}
    <div class="source">
      <svg class="file-icon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="2.5" width="18" height="19" rx="2.5" />
        <path d="M7 8h10M7 12h10M7 16h10M11.5 8v9" />
      </svg>
      <div class="names">
        {#if snapshot.source}
          <span class="file">
            <strong title={name}>{name}</strong>
            <span>· Excel file</span>
          </span>
          <span class="muted">
            On your computer, in the folder where you saved it.
          </span>
        {/if}
        {#if snapshot.source && summary}
          <span class="muted">{summary}</span>
        {/if}
      </div>
    </div>
    <p>
      Backup and sync are up to you. Keep the file in a folder your cloud
      storage syncs.
    </p>
    <div class="muted">
      <ExcelNotes />
    </div>
    <p role="alert">{alertText}</p>

    <div class="actions">
      <button disabled={refreshing} onclick={refresh}>Refresh</button>
      <button disabled={working} onclick={onSwitch}>Switch tracker</button>
    </div>
  </div>
</Section>

<style>
  /* Space sits above each filled child, so the empty live region leaves no gap. */
  .stack > :global(:not(:first-child, :empty)) {
    margin-top: var(--sh-space-4);
  }
  .stack :global(p) {
    margin-bottom: 0;
  }
  .source {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }
  .file-icon {
    flex: none;
    width: 28px;
    height: 28px;
    fill: none;
    stroke: var(--sh-moss);
    stroke-width: 1.4;
  }
  .file-icon rect {
    fill: var(--sh-hover);
  }
  .names {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: var(--sh-space-1);
    font-size: var(--sh-text-md);
  }
  .file {
    display: flex;
    gap: var(--sh-space-2);
    white-space: nowrap;
  }
  .file strong {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
