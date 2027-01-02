<!-- board HLD §7: the view root. Owns the controller; header actions, notice line, columns, panel, dialog and toasts. -->
<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import { sheetUrl } from "@/ui/shared/sheet-url";
  import { getServices } from "@/ui/shared/services";
  import AddDialog from "./AddDialog.svelte";
  import AppHeader from "@/ui/app/AppHeader.svelte";
  import BoardActions from "./toolbar/BoardActions.svelte";
  import CardPanel from "./panel/CardPanel.svelte";
  import { edgeScroll } from "./edge-scroll";
  import CollapsedColumn from "./columns/CollapsedColumn.svelte";
  import Column from "./columns/Column.svelte";
  import { createColumnMotion } from "./columns/column-motion";
  import type { Column as ColumnData } from "./model";
  import { keepFocus } from "./shared/card-el";
  import { DRAG_MOTION_MS, MOTION_MS, motionMs } from "./shared/motion";
  import { createBoard } from "./state/controller.svelte";
  import NoticeLine from "./NoticeLine.svelte";
  import Toasts from "./Toasts.svelte";

  /** Called whenever a load fails because no tracker is connected, so the shell can start set-up. */
  let {
    onunconfigured,
    onsetup,
  }: {
    onunconfigured?: () => void;
    /** Set up again on the notice about a file that cannot be used. */
    onsetup?: () => void;
  } = $props();

  const ctl = createBoard(getServices());
  let adding = $state(false);

  const snapshot = $derived(ctl.snapshot);
  const filtered = $derived(
    ctl.view.query.trim() !== "" ||
      ctl.view.date.kind !== "any" ||
      ctl.view.statuses.length > 0,
  );
  const url = $derived(snapshot === null ? null : sheetUrl(snapshot));

  $effect(() => {
    if ((ctl.loadError as { code?: string } | null)?.code === "NotConfigured")
      onunconfigured?.();
  });

  $effect.pre(() => {
    void ctl.board;
    untrack(() => void keepFocus(ctl));
  });

  /** A card being named stands first; its column stays open (any-status HLD §3.6). */
  const isFolded = (column: ColumnData) =>
    column.last &&
    !ctl.view.lastExpanded &&
    ctl.drag === null &&
    !column.cards[0]?.naming;

  let boardEl: HTMLElement | undefined;
  const motion = createColumnMotion();
  /** What the widths of the columns follow: the columns, the folded one and the docked panel. */
  const widths = $derived(
    JSON.stringify([
      ctl.board.columns.map((c) => [c.id, isFolded(c)]),
      ctl.selected !== null,
    ]),
  );
  $effect.pre(() => {
    void widths;
    untrack(() => boardEl && motion.capture(boardEl));
  });
  $effect(() => {
    void widths;
    untrack(() => {
      const ms = ctl.drag !== null ? DRAG_MOTION_MS : MOTION_MS;
      if (boardEl) motion.play(boardEl, motionMs(ms));
    });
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
        {:else}<span class="file" title={snapshot.source.name}>
            {snapshot.source.name}
          </span>{/if}
      {/if}
    {/snippet}
    {#snippet actions()}
      <BoardActions {ctl} {filtered} onadd={() => (adding = true)} />
    {/snippet}
  </AppHeader>
  <NoticeLine {ctl} {onsetup} />
  <div class="main">
    <main
      bind:this={boardEl}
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
        {#if isFolded(column)}
          <CollapsedColumn
            {column}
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
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  /* The old outline of a column that gets narrower, behind its content (columns/column-motion.ts). */
  .board :global(.shell) {
    position: absolute;
    z-index: -1; /* style-ok: behind the content of its own column */
    top: 0;
    bottom: 0;
    left: 0;
    background: var(--col-bg);
  }
</style>
