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
    gap: 8px 20px;
    padding-top: 20px;
    border-top: 1px solid var(--sh-line);
    color: var(--sh-muted);
    font-size: 0.9rem;
  }
</style>
