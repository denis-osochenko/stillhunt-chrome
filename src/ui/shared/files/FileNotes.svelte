<!-- The notes every user of an Excel tracker gets: on the Done step and in Settings. -->
<script lang="ts">
  import { FILE_NOTES } from "@/ui/shared/files/notes";
</script>

<ul>
  {#each FILE_NOTES as note (note)}<li>{note}</li>{/each}
</ul>

<style>
  ul {
    margin: 0;
    padding-left: var(--sh-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
</style>
