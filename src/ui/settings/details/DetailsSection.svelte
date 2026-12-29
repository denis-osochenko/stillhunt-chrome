<!-- my-details PRD §6: the list of details, saved field by field. What a change does is in controller.svelte.ts. -->
<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { DETAILS_SECTION } from "@/platform/app-page";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { DETAILS_TITLE } from "@/tracker/details";
  import Section from "@/ui/kit/Section.svelte";
  import { getServices } from "@/ui/shared/services";
  import { createAfterPress } from "./after-press";
  import { createDetails } from "./controller.svelte";
  import DetailRow from "./DetailRow.svelte";
  import type { Row } from "./rows";

  let { snapshot }: { snapshot: TrackerSnapshot } = $props();
  const details = createDetails(getServices().rpc);
  $effect.pre(() => {
    const s = snapshot;
    untrack(() => details.update(s));
  });

  const afterPress = createAfterPress();
  onDestroy(() => {
    details.flush();
    afterPress.destroy();
  });

  let undoButton = $state<HTMLButtonElement>();
  let addButton = $state<HTMLButtonElement>();
  /** The name taken out last: its row gets the focus when the detail is back. */
  let removed = "";
  let undoHadFocus = false;
  /** The row whose field was left with the press that is still going on. */
  let left: Row | null = null;

  // The focus never falls off the page when Undo or the focused row disappears.
  $effect.pre(() => {
    void details.canUndo;
    undoHadFocus =
      undoButton !== undefined && document.activeElement === undoButton;
  });
  $effect(() => {
    if (details.canUndo) {
      if (document.activeElement === document.body) undoButton?.focus();
    } else if (undoHadFocus) {
      const back = untrack(() =>
        details.rows.find((r) => r.saved?.name === removed),
      );
      if (back) focusOn(`detail-${back.id}-remove`);
      else addButton?.focus();
    }
  });

  const focusOn = (id: string) => document.getElementById(id)?.focus();

  /** Leaving a field saves it; leaving the row also drops a new row that is still empty. */
  function leaveField(r: Row, stays: () => boolean): void {
    left = r;
    afterPress.run(() => {
      left = null;
      // The window lost the focus, not the field: no error while the user is away.
      if (stays()) details.commit(r, { quiet: !document.hasFocus() });
      else details.leave(r);
    });
  }

  async function add(): Promise<void> {
    const r = details.add();
    await tick();
    focusOn(`detail-${r.id}-name`);
  }

  async function remove(r: Row): Promise<void> {
    // The typing in another row came first; saved after the removal, it would withdraw Undo.
    if (left !== null && left !== r) afterPress.now();
    removed = r.saved?.name ?? "";
    const undoable = details.remove(r);
    await tick();
    (undoable ? undoButton : addButton)?.focus();
  }

  function beforeunload(e: BeforeUnloadEvent): void {
    details.flush();
    if (details.losesOnClose) e.preventDefault();
  }
</script>

<svelte:window
  onpagehide={() => details.flush()}
  onbeforeunload={beforeunload}
/>

<Section
  title={DETAILS_TITLE}
  id={DETAILS_SECTION}
  addressed
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
  note="Kept in the My details tab of your sheet, so anyone you share the sheet with can read them."
>
  {#if !details.known}
    <p class="muted">Your details show here once your tracker has been read.</p>
  {:else}
    {#if details.rows.length > 0}
      <div class="table" class:plain={!details.writable}>
        <!-- Every field has its own accessible name. -->
        <div class="columns" aria-hidden="true">
          <span>Name</span>
          <span>Value</span>
        </div>
        <ul>
          {#each details.rows as row (row.id)}
            {#if details.writable}
              <DetailRow
                {row}
                onenter={() => details.commit(row)}
                onleavefield={(stays) => leaveField(row, stays)}
                onremove={() => void remove(row)}
              />
            {:else}
              <li>
                <span class="text">{row.name}</span>
                <span class="text" class:muted={!row.value}>
                  {row.value || "Not set"}
                </span>
              </li>
            {/if}
          {/each}
        </ul>
      </div>
    {:else if !details.writable}
      <p class="muted">No details in your sheet.</p>
    {/if}
    {#if details.writable}
      <div class="foot">
        <button type="button" bind:this={addButton} onclick={() => void add()}>
          Add a detail
        </button>
        <p role="status">{details.status}</p>
        {#if details.canUndo}
          <button
            type="button"
            class="link"
            bind:this={undoButton}
            onclick={() => details.undo()}
          >
            Undo
          </button>
        {/if}
      </div>
    {/if}
  {/if}
  <p role="alert">{details.problem}</p>
</Section>

<style>
  .table {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) auto;
    gap: var(--sh-space-2);
  }
  .plain {
    grid-template-columns: 160px minmax(0, 1fr);
  }
  .columns,
  ul,
  .plain li {
    display: grid;
    grid-template-columns: subgrid;
    grid-column: 1 / -1;
  }
  .columns span {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    row-gap: var(--sh-space-2);
  }
  .text {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-2) var(--sh-space-3);
    margin-top: var(--sh-space-3);
  }
  .foot p {
    margin: 0;
  }
  @media (max-width: 480px) {
    .table {
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) auto;
    }
    .plain {
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    }
  }
</style>
