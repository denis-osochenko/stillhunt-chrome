<!-- Excel PRD §4.5: what to know about an Excel tracker; on the Done step and in Settings. -->
<script lang="ts">
  import { DONT_EDIT_BOTH } from "./notes";

  const NOTES = [
    "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
    DONT_EDIT_BOTH,
    "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
  ];
</script>

<div>
  <p>Good to know</p>
  <ul>
    {#each NOTES as note (note)}<li>{note}</li>{/each}
  </ul>
</div>

<style>
  p {
    margin: 0;
    font-weight: var(--sh-weight-semibold);
  }
  ul {
    margin: var(--sh-space-2) 0 0;
    padding-left: var(--sh-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
  }
</style>
