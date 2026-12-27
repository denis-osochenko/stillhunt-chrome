<!-- Excel storage PRD §4.5: what to know about a tracker file. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
</script>

<section aria-labelledby="good-to-know">
  <h3 id="good-to-know">Good to know</h3>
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
</section>

<style>
  h3 {
    margin: 0 0 var(--sh-space-2);
    font-size: var(--sh-text-md);
  }

  ul {
    margin: 0;
    padding-left: var(--sh-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
</style>
