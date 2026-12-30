<!-- The three notes about an Excel tracker, on the Done step and in Settings (excel PRD §4.5). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";

  const notes = [
    "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
    `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
  ];
</script>

<div class="notes">
  <p id="file-notes">Good to know</p>
  <ul aria-labelledby="file-notes">
    {#each notes as note (note)}<li>{note}</li>{/each}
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
    gap: var(--sh-space-1);
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }
</style>
