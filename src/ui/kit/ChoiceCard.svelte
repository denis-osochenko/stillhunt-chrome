<!-- One of two big buttons of a choice: set-up's storage and "Create or open" steps. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    /** Unique on the page; names the parts for the accessible name and description. */
    id: string;
    title: string;
    tag?: string;
    disabled?: boolean;
    onclick: () => void;
    icon?: Snippet;
    /** The description, in phrasing content: it stands inside a button. */
    children: Snippet;
  };
  let {
    id,
    title,
    tag,
    disabled = false,
    onclick,
    icon,
    children,
  }: Props = $props();
</script>

<button
  type="button"
  class="choice"
  aria-labelledby="{id}-title"
  aria-describedby={tag ? `${id}-tag ${id}-desc` : `${id}-desc`}
  {disabled}
  {onclick}
>
  {@render icon?.()}
  <span class="head">
    <span class="title" id="{id}-title">{title}</span>
    {#if tag}<span class="tag" id="{id}-tag">{tag}</span>{/if}
  </span>
  <span class="desc" id="{id}-desc">{@render children()}</span>
</button>

<style>
  .choice {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-2);
    padding: var(--sh-space-5);
    min-height: 0;
    border-radius: var(--sh-radius-lg);
    text-align: left;
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading);
    background: var(--sh-surface);
  }

  .choice:hover:not(:disabled) {
    background: var(--sh-surface);
    border-color: var(--sh-heading);
  }

  .choice :global(svg) {
    width: 28px; /* style-ok: icon size */
    height: 28px; /* style-ok: icon size */
    fill: none;
    stroke: var(--sh-heading);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .head {
    align-self: stretch;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-1) var(--sh-space-2);
  }

  .title {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .tag {
    padding: 0 var(--sh-space-2);
    border: 1px solid var(--sh-moss);
    border-radius: var(--sh-radius-pill);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .desc {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
</style>
