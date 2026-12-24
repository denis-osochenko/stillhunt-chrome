<!-- A large choice in a set-up step: a button with an icon, a title and a description. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    id,
    title,
    tag,
    disabled = false,
    onclick,
    icon,
    children,
  }: {
    /** Unique on the page: names the title and the description. */
    id: string;
    title: string;
    /** A short mark beside the title, e.g. "Recommended". */
    tag?: string;
    disabled?: boolean;
    onclick: () => void;
    /** Paths on a 28 px grid. */
    icon: Snippet;
    children: Snippet;
  } = $props();
</script>

<button
  type="button"
  class="choice"
  aria-labelledby="{id}-title"
  aria-describedby="{id}-desc"
  {disabled}
  {onclick}
>
  <svg viewBox="0 0 28 28" aria-hidden="true">{@render icon()}</svg>
  <span class="head">
    <span class="title" id="{id}-title">{title}</span>
    {#if tag}<span class="tag">{tag}</span>{/if}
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

  svg {
    width: 28px; /* style-ok: icon size */
    height: 28px; /* style-ok: icon size */
    fill: none;
    stroke: var(--sh-heading);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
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
