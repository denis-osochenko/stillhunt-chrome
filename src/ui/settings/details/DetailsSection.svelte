<!-- my-details PRD §6: Settings → My details. -->
<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { applyChanges } from "@/tracker/details";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import DetailRow from "./DetailRow.svelte";
  import { keptList } from "./kept";
  import { isNewRow, type Row } from "./rows.svelte";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();

  const tracker = untrack(() => snapshot.source?.id);
  const kept = keptList(getServices(), tracker);
  const { list } = kept;
  kept.show(() => snapshot.source?.id === tracker);
  onDestroy(() => kept.hide());
  $effect.pre(() => list.sync(snapshot));

  const writable = $derived(canWrite(snapshot));
  const read = $derived(snapshot.details !== undefined);
  const shown = $derived(
    applyChanges(snapshot.details ?? [], snapshot.pendingDetails ?? []),
  );

  let rowsElement = $state<HTMLElement>();
  let addButton = $state<HTMLButtonElement>();
  let undoButton = $state<HTMLButtonElement>();

  // Undo goes away with a refused removal, a row when the sheet lost it: focus must not fall to the page.
  $effect.pre(() => {
    void [list.canUndo, list.rows];
    const used = document.activeElement;
    if (used === null || used === document.body) return;
    if (used !== undoButton && !rowsElement?.contains(used)) return;
    void tick().then(() => {
      if (document.activeElement === document.body) addButton?.focus();
    });
  });

  async function focusName(row: Row) {
    await tick();
    rowsElement
      ?.querySelector<HTMLInputElement>(`[data-row="${row.id}"] input`)
      ?.focus();
  }

  async function remove(row: Row) {
    const unsaved = isNewRow(row);
    list.remove(row);
    await tick();
    (unsaved ? addButton : undoButton)?.focus();
  }

  function undo() {
    const row = list.undo();
    if (row) void focusName(row);
  }
</script>

{#snippet columns()}
  <div class="detail-grid columns" aria-hidden="true">
    <span>Name</span>
    <span>Value</span>
  </div>
{/snippet}

<Section
  title="My details"
  description={[
    "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
  ]}
>
  {#if !read}
    <p class="muted">
      Your details show here after the next read of your sheet.
    </p>
  {:else if !writable}
    {#if shown.length > 0}
      {@render columns()}
      <ul>
        {#each shown as detail (detail.name)}
          <li class="detail-grid text">
            <span>{detail.name}</span>
            <span class:muted={detail.value === ""}>
              {detail.value || "Not set"}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  {:else}
    {#if list.rows.length > 0}
      {@render columns()}
    {/if}
    <ul bind:this={rowsElement}>
      {#each list.rows as row (row.id)}
        <li data-row={row.id}>
          <DetailRow {row} {list} onremove={remove} />
        </li>
      {/each}
    </ul>
    <!-- Keeping focus where it is: an empty row that vanished on mousedown would move the button from under the pointer. -->
    <button
      type="button"
      class="add"
      bind:this={addButton}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => focusName(list.add())}
    >
      Add a detail
    </button>
  {/if}
  <div class="line">
    <p role="status">{writable ? list.status : ""}</p>
    <p role="alert">{list.alert}</p>
    {#if list.canUndo && writable}
      <button
        type="button"
        class="link"
        bind:this={undoButton}
        onmousedown={(e) => e.preventDefault()}
        onclick={undo}
      >
        Undo
      </button>
    {/if}
  </div>
</Section>

<style>
  /* The two columns, shared by the headings and every row. */
  :global(.detail-grid) {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-3);
    align-items: center;
  }
  .columns {
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .text {
    min-height: var(--sh-control);
    overflow-wrap: anywhere;
    border-bottom: 1px solid var(--sh-line);
  }
  .add {
    margin-top: var(--sh-space-4);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-3);
    margin-top: var(--sh-space-3);
    /* Room for the message, so what follows does not move when it appears. */
    min-height: var(--sh-control);
  }
  .line p {
    margin: 0;
  }
  @media (max-width: 719px) {
    :global(.detail-grid) {
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) var(--sh-control);
      gap: var(--sh-space-2);
    }
  }
</style>
