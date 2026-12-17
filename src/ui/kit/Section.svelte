<!-- One settings section: heading and description left, controls right (options HLD §8). -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    description,
    id,
    children,
  }: {
    title: string;
    description?: string;
    id?: string;
    children: Snippet;
  } = $props();

  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const headingId = $derived(id ?? "section-" + slug(title));
</script>

<section class="section" aria-labelledby={headingId}>
  <div class="head">
    <h2 id={headingId}>{title}</h2>
    {#if description}
      <p>{description}</p>
    {/if}
  </div>
  <div class="body">{@render children()}</div>
</section>

<style>
  .section {
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr);
    gap: var(--sh-space-7);
    padding: var(--sh-space-6) 0;
  }
  /* Sections are siblings in the page; the border sits between them. */
  :global(.section + .section) {
    border-top: 1px solid var(--sh-line);
  }
  @media (max-width: 719px) {
    .section {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sh-space-4);
    }
  }
  h2 {
    margin: 0;
    font-size: var(--sh-text-lg);
    font-weight: var(--sh-weight-bold);
    color: var(--sh-heading);
  }
  p {
    margin: var(--sh-space-2) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
    line-height: var(--sh-leading);
  }
</style>
