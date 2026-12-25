<!-- add-page HLD §5: the confirmation after an add (done or queued), with the row just written. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { siteNames } from "@/sites/catalog";
  import StatusPill from "@/ui/kit/StatusPill.svelte";
  import type { createPopup } from "./controller.svelte";

  let { ctl }: { ctl: ReturnType<typeof createPopup> } = $props();
  const row = $derived(ctl.added);
  let heading = $state<HTMLHeadingElement>();
  // Keyboard focus would otherwise fall to the page when the form unmounts.
  onMount(() => heading?.focus());
</script>

{#if row}
  <div class="body">
    <div class="done">
      <span class="ring" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
      <h2 tabindex="-1" bind:this={heading}>{ctl.status.text}</h2>
    </div>

    <div class="written">
      <span class="co">{row.company}</span>
      {#if row.title !== ""}<span class="ti">{row.title}</span>{/if}
      {#if row.status !== "" || row.host !== ""}
        <span class="meta">
          {#if row.status !== ""}
            <StatusPill label={row.status} tone={row.tone} />
          {/if}
          {#if row.host !== ""}<span>on {row.host}</span>{/if}
        </span>
      {/if}
    </div>

    {#if ctl.status.kind === "added"}
      <p class="hint">
        Cards for this company on {siteNames()} now show its status.
      </p>
    {/if}
  </div>

  <footer class="pp-footer">
    {#if ctl.fileTracker}
      <!-- An Excel file has no sheet to open here (PRD §8.1 row 5): the one action is filled and at the right. -->
      <button
        type="button"
        class="primary only"
        onclick={() => ctl.addAnother()}
      >
        Add another
      </button>
    {:else}
      <button type="button" onclick={() => ctl.addAnother()}>
        Add another
      </button>
      {#if ctl.sheetName !== ""}
        <button
          type="button"
          class="primary"
          onclick={() => void ctl.openSheet()}
        >
          Open sheet
        </button>
      {/if}
    {/if}
  </footer>
{/if}

<style>
  .body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-5);
    padding: var(--sh-space-5) var(--sh-space-4) var(--sh-space-4);
    overflow: auto;
  }
  .done {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }
  .done h2 {
    margin: 0;
    font-size: var(--sh-text-md);
    color: var(--sh-text);
  }
  .ring {
    flex: none;
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1.5px solid var(--sh-moss);
  }
  .ring svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: var(--sh-heading);
    stroke-width: 2.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .written {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    padding: var(--sh-space-4) 0;
    border-top: 1px solid var(--sh-line);
    border-bottom: 1px solid var(--sh-line);
    min-width: 0;
  }
  .co {
    font-size: var(--sh-text-lg);
    font-weight: var(--sh-weight-bold);
    color: var(--sh-heading);
    overflow-wrap: anywhere;
  }
  .ti {
    color: var(--sh-text);
    overflow-wrap: anywhere;
  }
  .meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sh-space-3);
    margin-top: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .only {
    margin-left: auto;
  }
  .hint {
    margin: 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
</style>
