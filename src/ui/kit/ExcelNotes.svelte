<!-- excel PRD §4.5: what to know about an Excel tracker, on the Done step and in Settings. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
</script>

<div class="notes">
  <p class="title">Good to know</p>
  <ul>
    <li>
      Chrome may ask for access to this file again. If it offers "Allow on every
      visit", choose it.
    </li>
    <li>
      Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made
      in both at the same time can be lost.
    </li>
    <li>
      On another computer, wait for your cloud storage to finish syncing, then
      open the same file there.
    </li>
  </ul>
</div>

<style>
  .notes {
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
    line-height: var(--sh-leading);
  }
  .title {
    margin: 0;
    font-weight: var(--sh-weight-bold);
    color: var(--sh-heading);
  }
  ul {
    margin: var(--sh-space-2) 0 0;
    padding-left: var(--sh-space-5);
  }
  li + li {
    margin-top: var(--sh-space-1);
  }
</style>
