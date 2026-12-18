<!-- A status label chip; sh-pill carries the look, the tone (from the sheet colour) its colours; null is neutral. -->
<script lang="ts">
  import type { Tone } from "../../tracker/tone";
  import { toneStyle } from "./tone-style";

  let {
    label,
    tone,
    count,
  }: {
    label: string;
    tone: Tone | null;
    count?: number;
  } = $props();
</script>

<span class="sh-pill" style={toneStyle(tone)}>
  {label}{#if count !== undefined}<span class="sr-only">,&#32;</span><span
      class="count"
    >
      {count}
    </span>{/if}
</span>

<style>
  .count {
    font-weight: var(--sh-weight-regular);
  }
</style>
