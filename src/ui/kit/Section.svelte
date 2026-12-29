<!-- One settings section: heading and description left, controls right (branding.md §4). -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    description,
    note,
    id,
    addressed = false,
    aside,
    children,
  }: {
    title: string;
    description?: string;
    /** A second paragraph under the description. */
    note?: string;
    id?: string;
    /** An address can lead here: the heading can take the focus and stops below the sticky bar. */
    addressed?: boolean;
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
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (it takes the focus from script only) -->
    <h2 id={headingId} class:addressed tabindex={addressed ? -1 : undefined}>
      {title}
    </h2>
    {#if description}
      <p>{description}</p>
    {/if}
    {#if note}
      <p>{note}</p>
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
  .addressed {
    scroll-margin-top: calc(var(--sh-header-h) + var(--sh-space-5));
  }
  p {
    margin: var(--sh-space-2) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
    line-height: var(--sh-leading);
  }
</style>
