<!-- Job site toggles shared by onboarding (checkboxes) and settings (switches), plus the safety note. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { ADD_SITE_URL, PRODUCT_NAME, SITE_REQUEST_URL } from "@/config";
  import { SITES, type SiteEntry } from "@/sites/catalog";

  let {
    variant,
    on,
    busy = null,
    disabled = false,
    noteOpen = false,
    noSwitch = false,
    onToggle,
    extra,
  }: {
    variant: "checkbox" | "switch";
    on: Record<string, boolean>;
    busy?: string | null;
    disabled?: boolean;
    noteOpen?: boolean;
    /** Names the sites without offering to turn them on or off. */
    noSwitch?: boolean;
    onToggle: (siteId: string, next: boolean) => void;
    extra?: Snippet<[SiteEntry]>;
  } = $props();

  const NOTE = `Job sites may not welcome extensions that change how their pages look. Many extensions do exactly that on LinkedIn, and ${PRODUCT_NAME} is built to stay on the quiet side: it never automates anything, never sends requests to LinkedIn on its own and never copies LinkedIn data anywhere. It only dims, labels and sorts job cards and adds two choices to the date filter, in your own browser. We believe that is safe, but LinkedIn may still restrict accounts that use such tools, so the decision is yours. You can turn it off at any time.`;
</script>

<div class="sites">
  <ul>
    {#each SITES as site (site.id)}
      <li>
        <label class="row">
          {#if !noSwitch}<input
              type="checkbox"
              role={variant === "switch" ? "switch" : undefined}
              checked={on[site.id] ?? false}
              disabled={disabled || busy === site.id}
              onchange={(e) => {
                const next = e.currentTarget.checked;
                // Controlled: the box shows `on` until the caller changes it (a refused grant stays off).
                e.currentTarget.checked = on[site.id] ?? false;
                onToggle(site.id, next);
              }}
            />{/if}
          <span class="name">{site.name}</span>
        </label>
        <p class="blurb">{site.blurb}</p>
        {#if extra}{@render extra(site)}{/if}
      </li>
    {/each}
  </ul>

  {#if noteOpen}
    <div class="note">
      <p class="note-title">Is it safe?</p>
      <p class="note-text">{NOTE}</p>
    </div>
  {:else}
    <details class="note">
      <summary class="note-title">Is it safe?</summary>
      <p class="note-text">{NOTE}</p>
    </details>
  {/if}

  <p class="more">
    Your job site isn't listed?
    <a href={SITE_REQUEST_URL} target="_blank" rel="noreferrer">Ask for it</a>
    or
    <a href={ADD_SITE_URL} target="_blank" rel="noreferrer">add it yourself</a>.
  </p>
</div>

<style>
  .sites {
    display: grid;
    gap: var(--sh-space-4);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--sh-space-4);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }
  .name {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-bold);
    color: var(--sh-heading);
  }
  .blurb,
  .note-text,
  .more {
    margin: var(--sh-space-2) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
    line-height: var(--sh-leading);
  }
  .note {
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius);
    padding: var(--sh-space-3) var(--sh-space-4);
  }
  .note-title {
    margin: 0;
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-bold);
    color: var(--sh-heading);
  }
  summary {
    cursor: pointer;
  }
  .more {
    margin: 0;
  }
</style>
