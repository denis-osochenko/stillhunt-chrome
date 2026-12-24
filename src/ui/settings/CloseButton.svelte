<!-- Leaves Settings for the board: the X at the top-right of the Tracker section. -->
<script lang="ts">
  let { onclick }: { onclick: () => void } = $props();
</script>

<button
  class="close"
  aria-label="Close settings"
  title="Close settings"
  {onclick}
>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
</button>

<style>
  /* A round X: big enough to find at a glance, quiet until hovered. */
  button.close {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: var(--sh-control);
    height: var(--sh-control);
    padding: 0;
    border-radius: var(--sh-radius-pill);
    color: var(--sh-heading);
  }
  .close svg {
    width: 20px; /* style-ok: icon glyph size */
    height: 20px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 2.2;
    stroke-linecap: round;
  }
</style>
