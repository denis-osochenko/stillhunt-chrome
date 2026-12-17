<script lang="ts">
  import { PRODUCT_NAME } from "../../config";
  import { getServices } from "../services";

  const { about } = getServices();
</script>

<footer>
  <span>{PRODUCT_NAME} {about.version}</span>
  <a href={about.privacyUrl} target="_blank" rel="noreferrer">Privacy policy</a>
  <a href={about.issuesUrl} target="_blank" rel="noreferrer">Report a problem</a
  >
</footer>

<style>
  footer {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2) var(--sh-space-5);
    padding-top: var(--sh-space-5);
    border-top: 1px solid var(--sh-line);
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }
</style>
