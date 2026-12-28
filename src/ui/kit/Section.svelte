<!-- One settings section: heading and description left, controls right (branding.md §4). -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    description,
    more,
    id,
    focusable = false,
    aside,
    children,
  }: {
    title: string;
    description?: string;
    /** A second paragraph of the description. */
    more?: string;
    id?: string;
    /** The heading can take focus by script, and stops below the page's sticky bar when scrolled to (my-details HLD §6). */
    focusable?: boolean;
    /** A control pinned to the section's top-right corner, level with the heading. */
    aside?: Snippet;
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
    {#if focusable}
      <h2 id={headingId} tabindex="-1">{title}</h2>
    {:else}
      <h2 id={headingId}>{title}</h2>
    {/if}
    {#if description}
      <p>{description}</p>
    {/if}
    {#if more}
      <p>{more}</p>
    {/if}
  </div>
  <div class="body">{@render children()}</div>
  {#if aside}
    <div class="aside">{@render aside()}</div>
  {/if}
</section>

<style>
  .section {
    position: relative;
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
  .aside {
    position: absolute;
    top: var(--sh-space-5);
    right: 0;
  }
  h2 {
    margin: 0;
    font-size: var(--sh-text-lg);
    font-weight: var(--sh-weight-bold);
    color: var(--sh-heading);
  }
  /* Scrolled to, the heading rests just below the sticky bar. */
  h2[tabindex] {
    scroll-margin-top: calc(var(--sh-header-h) + var(--sh-space-4));
  }
  p {
    margin: var(--sh-space-2) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
    line-height: var(--sh-leading);
  }
</style>
