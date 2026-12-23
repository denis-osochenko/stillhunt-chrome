<!-- What to know about an Excel tracker: the Done step and Settings (Excel PRD §4.5, §6). -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
</script>

<ul>
  <li>
    Chrome may ask for access to this file again. If it offers "Allow on every
    visit", choose it.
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
  ul {
    margin: 0;
    padding-left: var(--sh-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
</style>
