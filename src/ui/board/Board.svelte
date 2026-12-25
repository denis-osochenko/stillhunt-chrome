<!-- board HLD §7: the view root. Owns the controller; header actions, notice line, columns, panel, dialog and toasts. -->
<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { sheetUrl } from "@/ui/shared/sheet-url";
  import { getServices } from "@/ui/shared/services";
  import { isFileTracker } from "@/ui/shared/file-state";
  import AddDialog from "./AddDialog.svelte";
  import AppHeader from "@/ui/app/AppHeader.svelte";
  import BoardActions from "./toolbar/BoardActions.svelte";
  import CardPanel from "./panel/CardPanel.svelte";
  import { edgeScroll } from "./edge-scroll";
  import CollapsedColumn from "./columns/CollapsedColumn.svelte";
  import Column from "./columns/Column.svelte";
  import { createBoard } from "./state/controller.svelte";
  import NoticeLine from "./NoticeLine.svelte";
  import Toasts from "./Toasts.svelte";

  /** Called whenever a load fails because no tracker is connected, so the shell can start set-up. */
  let {
    onunconfigured,
    onsetup,
  }: { onunconfigured?: () => void; onsetup?: () => void } = $props();

  const ctl = createBoard(getServices());
  let adding = $state(false);

  const snapshot = $derived(ctl.snapshot);
  const filtered = $derived(
    ctl.view.query.trim() !== "" ||
      ctl.view.date.kind !== "any" ||
      ctl.view.statuses.length > 0,
  );
  const url = $derived(snapshot === null ? null : sheetUrl(snapshot));
  const readOnly = $derived(snapshot?.readOnly === true);

  // A read-only board has no Add job button; a dialog open when the file stops being writable closes (PRD §7.2).
  $effect(() => {
    if (readOnly) adding = false;
  });

  $effect(() => {
    if ((ctl.loadError as { code?: string } | null)?.code === "NotConfigured")
      onunconfigured?.();
  });

  onMount(() => void ctl.init());
  onDestroy(() => ctl.destroy());
</script>

<div class="page">
  <AppHeader>
    {#snippet subtitle()}
      {#if snapshot?.source}
        {#if url}<a href={url} target="_blank" rel="noreferrer">
            {snapshot.source.name} ↗
          </a>
          <!-- An Excel file cannot be opened from the page: its name is plain text (PRD §8). -->
        {:else if isFileTracker(snapshot)}<span
            class="file"
            title={snapshot.source.name}
          >
            {snapshot.source.name}
          </span>
        {:else}{snapshot.source.name}{/if}
      {/if}
    {/snippet}
    {#snippet actions()}
      <BoardActions {ctl} {filtered} onadd={() => (adding = true)} />
    {/snippet}
  </AppHeader>
  <NoticeLine {ctl} {onsetup} />
  <div class="main">
    <main
      class="board"
      aria-label="Board"
      ondragover={(e) => {
        if (ctl.drag === null) return;
        const el = e.currentTarget;
        el.scrollLeft += edgeScroll(e.clientX, el.getBoundingClientRect());
      }}
    >
      {#if ctl.board.columns.length === 0}
        <!-- PRD §4: empty outlines until the first load ends. -->
        {#each [0, 1, 2, 3] as i (i)}
          <div class="outline" aria-hidden="true"></div>
        {/each}
      {/if}
      {#each ctl.board.columns as column (column.id)}
        {#if column.last && !ctl.view.lastExpanded && ctl.drag === null}
          <CollapsedColumn
            {column}
            dragging={ctl.drag !== null}
            onexpand={() => ctl.setView({ lastExpanded: true })}
          />
        {:else}
          <Column {column} {ctl} {filtered} />
        {/if}
      {/each}
    </main>
    <CardPanel {ctl} />
  </div>
  <AddDialog {ctl} open={adding} onclose={() => (adding = false)} />
  <Toasts {ctl} />
</div>

<style>
  .page {
    --col-bg: color-mix(in srgb, var(--sh-text) 6%, var(--sh-bg));
    display: flex;
    flex-direction: column;
    height: 100dvh;
  }
  .page :global(.bar a) {
    color: var(--sh-bar-text);
  }
  .file {
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: bottom;
  }
  /* Clips the overlay panel while it slides in from off-screen; clip, not hidden, so focus cannot scroll it. */
  .main {
    flex: 1;
    min-height: 0;
    display: flex;
    position: relative;
    overflow: clip;
  }
  .outline {
    flex: 1 1 0;
    min-width: 190px;
    border: 1px dashed var(--sh-line);
    border-radius: var(--sh-radius-lg);
  }
  .board {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: var(--sh-space-3);
    padding: var(--sh-space-4);
    overflow-x: auto;
  }
</style>
