<!-- The 56 px pine row of the Board and Settings views (board HLD §5.2). Set-up keeps BrandBar. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { PRODUCT_NAME } from "../../config";
  import Mark from "../Mark.svelte";
  import Ripples from "../kit/Ripples.svelte";

  let { subtitle, actions }: { subtitle: Snippet; actions: Snippet } = $props();
</script>

<header class="bar">
  <div class="mark-wrap">
    <Ripples />
    <Mark />
  </div>
  <div class="text">
    <h1 class="title">{PRODUCT_NAME}</h1>
    <span class="subtitle">{@render subtitle()}</span>
  </div>
  <div class="actions-row">{@render actions()}</div>
</header>

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    height: var(--sh-header-h);
    padding: 0 var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
    position: relative;
    overflow: hidden;
  }
  /* The global focus colour is the bar's own colour: draw the ring in the bar's text colour. */
  .bar :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  .mark-wrap {
    position: relative;
    width: 36px;
    height: 36px;
    flex: none;
  }
  .bar :global(.sh-mark) {
    width: 36px;
    height: 36px;
    flex: none;
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    position: relative;
  }
  .title {
    margin: 0;
    line-height: var(--sh-leading);
    color: var(--sh-bar-text);
    font-weight: var(--sh-weight-bold);
    font-size: var(--sh-text-lg);
  }
  .subtitle {
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions-row {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    flex: 1;
    min-width: 0;
    justify-content: flex-end;
    position: relative;
  }
</style>
