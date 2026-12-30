<!-- Three-segment progress above every step (add-page HLD §6). -->
<script lang="ts">
  import { TOTAL_STEPS } from "./progress";

  let { current }: { current: number } = $props();
  const segments = Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1);
</script>

<div class="progress">
  <div class="segments" aria-hidden="true">
    {#each segments as n (n)}<span class="segment" class:reached={n <= current}
      ></span>{/each}
  </div>
  <p class="caption">
    Step {current} of {TOTAL_STEPS}: choose where, pick a tracker, done
  </p>
</div>

<style>
  /* Spaced by gap: the page's block reset zeroes margins on every p inside it. */
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }

  .segments {
    display: flex;
    gap: var(--sh-space-2);
  }

  .segment {
    flex: 1;
    height: 4px;
    border-radius: var(--sh-radius-sm);
    background: var(--sh-field-line);
  }

  .segment.reached {
    background: var(--sh-focus);
  }

  .caption {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
</style>
