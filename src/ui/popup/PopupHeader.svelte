<!-- board HLD §10: the popup header: brand bar with the tracker name and the one Open board icon. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import BrandBar from "@/ui/kit/BrandBar.svelte";

  let { tracker, onopenboard }: { tracker: string; onopenboard: () => void } =
    $props();
</script>

{#snippet sub()}
  Adding to <strong class="name" title={tracker}>{tracker}</strong>
{/snippet}

{#snippet icons()}
  <span class="icons">
    <button
      type="button"
      class="icon"
      aria-label="Open board"
      title="Open board"
      onclick={() => onopenboard()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <!-- The board glyph: three columns of decreasing height (mockup screen 10). -->
        <rect x="3" y="4" width="5" height="16" rx="1.2" />
        <rect x="9.5" y="4" width="5" height="11" rx="1.2" />
        <rect x="16" y="4" width="5" height="7" rx="1.2" />
      </svg>
    </button>
  </span>
{/snippet}

<BrandBar
  size="popup"
  title={PRODUCT_NAME}
  subtitle={tracker !== "" ? sub : undefined}
  actions={icons}
/>

<style>
  .icons {
    display: flex;
    align-items: center;
  }
  .icon {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    min-height: var(--sh-control);
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    color: var(--sh-bar-icon);
  }
  .icon:hover:not(:disabled) {
    background: var(--sh-bar-line);
    color: var(--sh-bar-text);
  }
  .icon svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  strong {
    color: var(--sh-bar-text);
  }
  /* A long file name is cut short; the tooltip has the whole of it. */
  .name {
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: bottom;
  }
</style>
