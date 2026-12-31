<!-- board HLD §7 Panel: the labels of the Status cell in order, each with its category dot; the last is current (PRD §7.3). -->
<script lang="ts">
  import type { TrackerSchema } from "@/tracker/types";
  import { toneStyle } from "@/ui/kit/tone-style";
  import { labelTone } from "../model";

  let { labels, schema }: { labels: string[]; schema: TrackerSchema | null } =
    $props();
</script>

<div class="history">
  <span class="lbl">Status history</span>
  <ol>
    {#each labels as label, i (i)}
      <li class={{ cur: i === labels.length - 1 }}>
        <span
          class="sh-dot"
          style={toneStyle(schema ? labelTone(schema, label) : null)}
          aria-hidden="true"
        ></span>
        <span>{label}</span>
        {#if i === labels.length - 1}<span class="muted">
            &#32;· current
          </span>{/if}
      </li>
    {/each}
  </ol>
</div>

<style>
  .lbl {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ol {
    margin: var(--sh-space-1) 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--sh-text-sm);
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    padding: 3px 0; /* style-ok: a tight list row */
  }
  .cur {
    font-weight: var(--sh-weight-bold);
  }
  .muted {
    font-weight: var(--sh-weight-regular);
    color: var(--sh-muted);
  }
</style>
