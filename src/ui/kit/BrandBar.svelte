<!-- The dark green band at the top of every extension page (branding.md §4). -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Mark from "../Mark.svelte";
  import Ripples from "../app/Ripples.svelte";

  let {
    title,
    size,
    narrow = false,
    subtitle,
    actions,
  }: {
    title: string;
    size: "popup" | "page";
    /** Content aligns with the narrow column (set-up) instead of the page column. */
    narrow?: boolean;
    subtitle?: Snippet;
    actions?: Snippet;
  } = $props();
</script>

<header class="bar {size}" class:narrow>
  <div class="row">
    <div class="mark-wrap">
      <Ripples />
      <Mark />
    </div>
    <div class="text">
      <h1 class="title">{title}</h1>
      {#if subtitle}
        <span class="subtitle">{@render subtitle()}</span>
      {/if}
    </div>
    {#if actions}
      <div class="bar-actions">{@render actions()}</div>
    {/if}
  </div>
</header>

<style>
  .bar {
    background: var(--sh-bar);
    position: relative;
    overflow: hidden;
  }
  /* The global focus colour is the bar's own colour: draw the ring in the bar's text colour. */
  .bar :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  .bar :global(.sh-mark) {
    width: 36px;
    height: 36px;
    flex: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    position: relative;
  }
  .page .row {
    max-width: var(--sh-page-w);
    margin: 0 auto;
    height: var(--sh-bar-h);
    padding: 0 var(--sh-space-5);
  }
  .page.narrow .row {
    max-width: calc(var(--sh-narrow-w) + var(--sh-space-5) * 2);
  }
  .popup .row {
    padding: var(--sh-space-3) var(--sh-space-2) var(--sh-space-3)
      var(--sh-space-4);
  }
  .mark-wrap {
    position: relative;
    width: 36px;
    height: 36px;
    flex: none;
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .title {
    display: block;
    margin: 0;
    line-height: var(--sh-leading);
    color: var(--sh-bar-text);
    font-weight: var(--sh-weight-bold);
    font-size: var(--sh-text-md);
  }
  .page .title {
    font-size: var(--sh-text-lg);
  }
  .subtitle {
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar-actions {
    margin-left: auto;
  }
</style>
