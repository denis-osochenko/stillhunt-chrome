<!-- What the Tracker section adds for a file: where it is, who backs it up, and the notes (excel PRD §6, §8.1). -->
<script lang="ts">
  import FileNotes from "@/ui/file/FileNotes.svelte";
</script>

<div class="excel">
  <p class="muted">On your computer, in the folder where you saved it.</p>
  <p>
    Backup and sync are up to you. Keep the file in a folder your cloud storage
    syncs.
  </p>
  <FileNotes />
</div>

<style>
  .excel {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }
  .excel p {
    margin: 0;
  }
</style>
