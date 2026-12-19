<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { getServices } from "@/ui/shared/services";

  const { about } = getServices();
</script>

<!-- Outside <main> so it stays the page's contentinfo landmark; same column as <main>. -->
<footer>
  <div class="links">
    <span>{PRODUCT_NAME} {about.version}</span>
    <a href={about.privacyUrl} target="_blank" rel="noreferrer">
      Privacy policy
    </a>
    <a href={about.issuesUrl} target="_blank" rel="noreferrer">
      Report a problem
    </a>
  </div>
</footer>

<style>
  footer {
    max-width: var(--sh-page-w);
    margin: 0 auto;
    padding: 0 var(--sh-space-5) var(--sh-space-7);
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2) var(--sh-space-5);
    padding-top: var(--sh-space-5);
    border-top: 1px solid var(--sh-line);
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }
</style>
