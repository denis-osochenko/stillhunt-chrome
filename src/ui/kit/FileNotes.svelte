<!-- Excel PRD §4.5: what to know about a tracker file, on the Done step and in Settings. -->
<script lang="ts">
  import { FILE_NOTES } from "@/ui/shared/tracker-words";
</script>

<ul class="notes">
  {#each FILE_NOTES as note (note)}<li>{note}</li>{/each}
</ul>

<style>
  .notes {
    margin: 0;
    padding-left: var(--sh-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }
</style>
