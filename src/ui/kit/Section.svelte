<!-- One settings section: heading and description left, controls right (branding.md §4). -->
<script lang="ts">
  import { untrack, type Snippet } from "svelte";

  let {
    title,
    description,
    id,
    aside,
    children,
    focus,
    onfocused,
  }: {
    title: string;
    description?: string;
    id?: string;
    /** A control pinned to the section's top-right corner, level with the heading. */
    aside?: Snippet;
    children: Snippet;
    /** True asks for the heading: scrolled to and focused (my-details HLD §9.4). */
    focus?: boolean;
    onfocused?: () => void;
  } = $props();

  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const headingId = $derived(id ?? "section-" + slug(title));

  let heading: HTMLHeadingElement;
  // A derived value, so the effect runs only when the request itself changes.
  const wanted = $derived(focus === true);
  $effect(() => {
    if (!wanted) return;
    // Untracked: what the callback reads must not focus the heading again.
    untrack(() => {
      heading.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
      onfocused?.();
    });
  });
</script>

<section class="section" aria-labelledby={headingId}>
  <div class="head">
    <!-- Only -1, or none: focusable by script, never a tab stop. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <h2
      bind:this={heading}
      id={headingId}
      tabindex={focus === undefined ? undefined : -1}
    >
      {title}
    </h2>
    {#if description}
      <p>{description}</p>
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
    /* Stops just below the sticky header. */
    scroll-margin-top: calc(var(--sh-header-h) + var(--sh-space-4));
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
