<!-- A 40 px ghost icon button for the pine bar with a real tooltip (board HLD §5.2). The name is aria-label; the tip is decorative. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    label,
    tip = label,
    onclick,
    children,
  }: {
    label: string;
    tip?: string;
    onclick(): void;
    children: Snippet;
  } = $props();
</script>

<button class="icon-btn" aria-label={label} data-tip={tip} {onclick}>
  {@render children()}
</button>

<style>
  button.icon-btn {
    position: relative;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: var(--sh-control);
    height: var(--sh-control);
    min-height: 0;
    margin: 0;
    padding: 0;
    background: transparent;
    border-color: transparent;
    color: var(--sh-bar-icon);
  }
  button.icon-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--sh-bar-text) 12%, transparent);
    border-color: transparent;
    color: var(--sh-bar-text);
  }
  .icon-btn :global(svg) {
    width: 22px; /* style-ok: icon glyph size */
    height: 22px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Tooltip: below, centred; hover waits, keyboard focus shows at once. */
  .icon-btn::after {
    content: attr(data-tip);
    position: absolute;
    top: calc(100% + var(--sh-space-2));
    left: 50%;
    transform: translateX(-50%);
    z-index: var(--sh-z-top);
    padding: var(--sh-space-1) var(--sh-space-2);
    background: var(--sh-paper);
    color: var(--sh-ink);
    border-radius: var(--sh-radius-sm);
    box-shadow: var(--sh-shadow-pop);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transition: opacity 120ms ease;
  }
  .icon-btn:hover::after {
    opacity: 1;
    transition-delay: 300ms;
  }
  .icon-btn:focus-visible::after {
    opacity: 1;
    transition-delay: 0s;
  }
  @media (prefers-reduced-motion: reduce) {
    .icon-btn::after {
      transition: none;
    }
  }
</style>
