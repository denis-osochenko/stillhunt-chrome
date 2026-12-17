<!-- add-page HLD §5: the confirmation after an add (done or queued), with the row just written. -->
<script lang="ts">
  import { onMount } from "svelte";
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
            {#if row.color}
              <span
                class="pp-dot"
                style:background-color={row.color}
                aria-hidden="true"
              ></span>
            {/if}
            <span class="st">{row.status}</span>
          {/if}
          {#if row.host !== ""}<span>on {row.host}</span>{/if}
        </span>
      {/if}
    </div>

    {#if ctl.status.kind === "added"}
      <p class="hint">LinkedIn cards for this company now show its status.</p>
    {/if}
  </div>

  <footer class="pp-footer">
    <button type="button" class="pp-quiet" onclick={() => ctl.addAnother()}
      >Add another</button
    >
    {#if ctl.sheetName !== ""}
      <button
        type="button"
        class="pp-footer-main"
        onclick={() => void ctl.openSheet()}>Open sheet</button
      >
    {/if}
  </footer>
{/if}

<style>
  .body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 28px 16px 16px;
    overflow: auto;
  }
  .done {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .done h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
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
    gap: 6px;
    padding: 16px 0;
    border-top: 1px solid var(--sh-line);
    border-bottom: 1px solid var(--sh-line);
    min-width: 0;
  }
  .co {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--sh-heading);
    overflow-wrap: anywhere;
  }
  .ti {
    font-size: 15px;
    color: var(--sh-text);
    overflow-wrap: anywhere;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    font-size: 13px;
    color: var(--sh-muted);
  }
  .st {
    color: var(--sh-text);
  }
  .hint {
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--sh-muted);
  }
</style>
