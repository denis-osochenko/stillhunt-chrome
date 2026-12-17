<!-- A status label chip; the sh-pill and sh-tone-* classes carry the look. -->
<script lang="ts">
  let {
    label,
    tone,
    count,
  }: {
    label: string;
    tone: "quiet" | "progress" | "offer" | "closed";
    count?: number;
  } = $props();
</script>

<span class="sh-pill sh-tone-{tone}"
  >{label}{#if count !== undefined}<span class="sr-only">,&#32;</span><span
      class="count">{count}</span
    >{/if}</span
>

<style>
  .count {
    font-weight: var(--sh-weight-regular);
  }
</style>
