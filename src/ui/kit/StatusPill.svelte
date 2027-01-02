<!-- A status label chip; sh-pill carries the look, the tone (from the sheet colour) its colours; null is neutral. -->
<script lang="ts">
  import type { Tone } from "@/tracker/tone";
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
  <span class="t">{label}</span>{#if count !== undefined}<span class="sr-only">
      ,&#32;
    </span><span class="count">
      {count}
    </span>{/if}
</span>

<style>
  /* A status can be 100 characters long: it is cut off where its place ends. */
  .sh-pill {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
  }
  .t {
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: var(--sh-leading-tight);
  }
  .count {
    font-weight: var(--sh-weight-regular);
  }
</style>
