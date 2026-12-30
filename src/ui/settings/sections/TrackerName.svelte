<!-- The connected tracker: its name, a link where there is one to open, and its storage type (excel PRD §6, §8.1). -->
<script lang="ts">
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { wordsFor } from "@/ui/storage/words";
  import { sheetUrl } from "@/ui/shared/sheet-url";

  let { snapshot }: { snapshot: TrackerSnapshot } = $props();
  const name = $derived(snapshot.source?.name ?? "");
  const url = $derived(sheetUrl(snapshot));
</script>

<div class="name">
  {#if url}<a href={url} target="_blank" rel="noreferrer">
      <strong>{name}</strong>
    </a>{:else}<strong title={name}>{name}</strong>{/if}
  <span class="muted">· {wordsFor(snapshot.backend).type}</span>
</div>

<style>
  .name {
    display: flex;
    align-items: baseline;
    gap: var(--sh-space-2);
    min-width: 0;
  }
  strong {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    flex: none;
  }
</style>
