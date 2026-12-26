<!-- my-details PRD §6: the My details section of Settings, between Appearance and Statuses. Markup only; the rules live in my-details.svelte.ts. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { MY_DETAILS_HASH } from "@/ui/shared/app-view";
  import { getServices } from "@/ui/shared/services";
  import { createMyDetails } from "./my-details.svelte";
  import type { DetailRow } from "./my-details-rows";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();

  // The section's heading id; the page scrolls to it and focuses it for the hash.
  const HEADING_ID = "my-details";
  const editor = createMyDetails(rpc);
  // add-page HLD §4.3: write controls only when the tracker is writable.
  const writable = $derived(canWrite(snapshot));
  let focusId = $state<number | null>(null);
  let undoButton = $state<HTMLButtonElement>();

  // Only reads the snapshot: nothing is written on open.
  $effect(() => {
    editor.sync(
      snapshot.details ?? [],
      snapshot.pendingWrites,
      snapshot.failed ?? [],
    );
  });

  /** Opened from the popup: the section's heading just below the bar, focused. */
  function reveal(): void {
    if (location.hash !== MY_DETAILS_HASH) return;
    const heading = document.getElementById(HEADING_ID);
    if (heading === null) return;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }
  onMount(reveal);

  /**
   * A Name or Value field lost focus. Focus that moves to another control of the same
   * row (Tab from Name to Value, or from Value to Remove) still saves the field; only
   * leaving the row may drop a new row that is still empty.
   */
  function leavingRow(e: FocusEvent): boolean {
    const next = e.relatedTarget;
    const row = (e.currentTarget as Element).closest("li");
    return !(next instanceof Node && row !== null && row.contains(next));
  }

  /** Puts the caret in a new row's Name. */
  function focusWhen(node: HTMLInputElement, on: boolean) {
    if (on) node.focus();
  }

  /** The messages of both fields of a row, one after the other. */
  function problemOf(r: DetailRow): string {
    return [r.nameError, r.valueError].filter((t) => t !== "").join(" ");
  }

  function valueLabel(r: DetailRow): string {
    return r.saved !== null ? `${r.saved.name} value` : "Value";
  }

  function addDetail(): void {
    focusId = editor.addRow();
  }

  async function remove(r: DetailRow): Promise<void> {
    const offered = await editor.remove(r.id);
    if (!offered) return;
    await tick();
    undoButton?.focus();
  }
</script>

<svelte:window onhashchange={reveal} />

<Section
  title="My details"
  id={HEADING_ID}
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
>
  {#snippet head()}
    <p class="more">
      Kept in the My details tab of your sheet, so anyone you share the sheet
      with can read them.
    </p>
  {/snippet}
  <div class="list">
    <div class="grid heads" aria-hidden="true">
      <span>Name</span>
      <span>Value</span>
    </div>
    <ul class="rows">
      {#each editor.rows as row (row.id)}
        <li class="row" class:read={!writable}>
          {#if writable}
            <input
              class="name"
              aria-label="Name"
              bind:value={row.name}
              use:focusWhen={row.id === focusId}
              onblur={(e) => void editor.commitName(row.id, leavingRow(e))}
              onkeydown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void editor.commitName(row.id, false);
                }
              }}
            />
            <input
              class="value"
              aria-label={valueLabel(row)}
              placeholder="Not set"
              bind:value={row.value}
              onblur={(e) => {
                // The name goes first; a new row with neither a name nor a value disappears when left.
                void editor.commitName(row.id, leavingRow(e));
                void editor.commitValue(row.id);
              }}
              onkeydown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void editor.commitName(row.id, false);
                  void editor.commitValue(row.id);
                }
              }}
            />
            <button
              type="button"
              class="remove"
              aria-label={row.saved !== null
                ? `Remove ${row.saved.name}`
                : "Remove this detail"}
              onclick={() => void remove(row)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5" />
              </svg>
              Remove
            </button>
            <p role="alert" class="problem">{problemOf(row)}</p>
          {:else}
            <span class="name-text">{row.saved?.name ?? row.name}</span>
            <span class="value-text" class:empty={row.value === ""}>
              {row.value === "" ? "Not set" : row.value}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if writable}
      <div class="actions">
        <button type="button" onclick={addDetail}>Add a detail</button>
      </div>
    {/if}
    <div class="line">
      <p role="status">{editor.message}</p>
      {#if editor.undo !== null && writable}
        <button
          type="button"
          class="link"
          bind:this={undoButton}
          aria-label="Undo"
          onclick={() => void editor.restore()}
        >
          Undo
        </button>
      {/if}
    </div>
  </div>
</Section>

<style>
  :global(#my-details) {
    scroll-margin-top: calc(var(--sh-header-h) + var(--sh-space-4));
  }
  .more {
    margin: var(--sh-space-2) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
    line-height: var(--sh-leading);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    min-width: 0;
  }
  .grid,
  .row {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) auto;
    gap: var(--sh-space-2) var(--sh-space-3);
    align-items: center;
  }
  .row.read {
    grid-template-columns: 160px minmax(0, 1fr);
  }
  .heads {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .name,
  .name-text {
    width: 160px;
    min-width: 0;
  }
  .value,
  .value-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .value-text.empty {
    color: var(--sh-muted);
  }
  .name-text {
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }
  .remove {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-1);
  }
  .remove svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* A row's message spans Name and Value; alert regions keep their own spacing from base.css. */
  .problem {
    grid-column: 1 / -1;
    margin: 0;
    max-width: none;
    font-size: var(--sh-text-sm);
    color: var(--sh-alert);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-3);
    min-height: var(--sh-control);
  }
  .line p {
    margin: 0;
    max-width: none;
  }
</style>
