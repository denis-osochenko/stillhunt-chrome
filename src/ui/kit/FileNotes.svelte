<!-- excel PRD §4.5: what to know about a tracker kept in a file. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
</script>

<ul class="file-notes">
  <li>
    Chrome may ask for access to this file again. If it offers “Allow on every
    visit”, choose it.
  </li>
  <li>
    Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made in
    both at the same time can be lost.
  </li>
  <li>
    On another computer, wait for your cloud storage to finish syncing, then
    open the same file there.
  </li>
</ul>

<style>
  .file-notes {
    margin: 0;
    padding-left: var(--sh-space-5);
    display: grid;
    gap: var(--sh-space-2);
  }
</style>
