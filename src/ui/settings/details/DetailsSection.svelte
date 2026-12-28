<!-- Settings, My details: the list of the My details tab (my-details PRD §6, HLD §9). -->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { parseDetails } from "@/tracker/details";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import DetailRow from "./DetailRow.svelte";
  import { createDetailsEditor } from "./editor.svelte";

  type Props = {
    snapshot: TrackerSnapshot;
    focus?: boolean;
    onfocused?: () => void;
  };
  let { snapshot, focus, onfocused }: Props = $props();
  const { rpc } = getServices();

  const editor = createDetailsEditor({
    change: (change) => rpc("tracker.changeDetails", { change }),
    cancel: (id) => rpc("tracker.cancelPending", { id }),
    snapshot: () => snapshot,
  });
  $effect(() => editor.sync());

  const writable = $derived(canWrite(snapshot));
  const details = $derived(snapshot.details ?? parseDetails(undefined));

  let list = $state<HTMLElement>();
  let addButton = $state<HTMLButtonElement>();
  let undoButton = $state<HTMLButtonElement>();
  /** The row of the last Remove, for the focus after Undo. */
  let removed: { id: number; name: string } | null = null;

  const nameField = (id: number | undefined) =>
    list?.querySelector<HTMLInputElement>(`[data-row="${id}"] input`);

  /** The focus is on nothing: what held it left the page. */
  const lost = () =>
    document.activeElement === null || document.activeElement === document.body;

  // A load or a refusal can drop the row the user is in: go to the one now in its place.
  $effect.pre(() => {
    const rows = editor.rows;
    untrack(() => {
      const held = document.activeElement?.closest<HTMLElement>("[data-row]");
      if (!held || !list?.contains(held)) return;
      if (rows.some((r) => String(r.id) === held.dataset.row)) return;
      const at = [...list.querySelectorAll("[data-row]")].indexOf(held);
      void tick().then(() => {
        if (!lost()) return;
        const next = editor.rows[Math.min(at, editor.rows.length - 1)];
        (nameField(next?.id) ?? addButton)?.focus();
      });
    });
  });

  async function add(button: HTMLButtonElement) {
    // First, so the field that had the focus is committed and left.
    button.focus();
    const id = editor.add();
    await tick();
    nameField(id)?.focus();
  }

  async function remove(id: number, button: HTMLButtonElement) {
    button.focus();
    const at = editor.rows.findIndex((r) => r.id === id);
    const row = editor.rows[at];
    // Leaving the row may have dropped it already.
    if (!row) return;
    const { local } = row;
    const next = editor.rows[at + 1]?.id;
    if (!local) removed = { id, name: row.saved?.name ?? row.name.trim() };
    const answered = editor.remove(id);
    await tick();
    if (local) (nameField(next) ?? addButton)?.focus();
    else undoButton?.focus();
    await answered;
    await tick();
    // The removal failed: the row is back and Undo is gone.
    if (lost()) nameField(id)?.focus();
  }

  async function undo(button: HTMLButtonElement) {
    button.focus();
    const target = removed;
    await editor.undo();
    await tick();
    // Still on Undo after a failure; elsewhere if the user moved on.
    if (!target || (!lost() && document.activeElement !== undoButton)) return;
    const row =
      editor.rows.find((r) => r.id === target.id) ??
      editor.rows.find((r) => r.saved?.name === target.name);
    nameField(row?.id)?.focus();
  }
</script>

<Section
  title="My details"
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
  {focus}
  {onfocused}
>
  <p class="shared">
    Kept in the My details tab of your sheet, so anyone you share the sheet with
    can read them.
  </p>

  {#if writable}
    <div class="editor" bind:this={list}>
      <div class="columns" aria-hidden="true">
        <span>Name</span>
        <span>Value</span>
      </div>
      {#each editor.rows as row (row.id)}
        <DetailRow
          {row}
          onName={(text) => editor.setName(row.id, text)}
          onValue={(text) => editor.setValue(row.id, text)}
          onCommit={(field) => void editor.commit(row.id, field)}
          onLeave={() => editor.leaveRow(row.id)}
          onRemove={(button) => void remove(row.id, button)}
        />
      {/each}
      <button
        type="button"
        class="add"
        bind:this={addButton}
        onmousedown={(e) => e.preventDefault()}
        onclick={(e) => void add(e.currentTarget)}
      >
        Add a detail
      </button>
    </div>
  {:else}
    <dl>
      {#each details as d (d.row + d.name)}
        <div class="pair">
          <dt>{d.name}</dt>
          <dd class:unset={d.value === ""}>{d.value || "Not set"}</dd>
        </div>
      {/each}
    </dl>
  {/if}

  <div class="line">
    <p role="status">{editor.status}</p>
    {#if editor.undoable && writable}
      <button
        type="button"
        class="undo"
        bind:this={undoButton}
        onmousedown={(e) => e.preventDefault()}
        onclick={(e) => void undo(e.currentTarget)}
      >
        Undo
      </button>
    {/if}
  </div>
  <p role="alert">{editor.alert}</p>
</Section>

<style>
  p,
  dl,
  dd {
    margin: 0;
  }
  .shared {
    margin-bottom: var(--sh-space-4);
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
  .editor {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }
  /* The columns of a DetailRow. */
  .columns {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-3);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .add {
    align-self: flex-start;
  }
  .pair {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: var(--sh-space-3);
    padding: var(--sh-space-2) 0;
    border-bottom: 1px solid var(--sh-line);
    overflow-wrap: anywhere;
  }
  dt {
    font-weight: var(--sh-weight-semibold);
  }
  .unset {
    color: var(--sh-muted);
  }
  /* Undo keeps its place while the words beside it change. */
  .line {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    min-height: var(--sh-control-sm);
    margin-top: var(--sh-space-3);
  }
  .line p {
    flex: 1;
  }
  .undo {
    min-height: var(--sh-control-sm);
  }
  p[role="alert"] {
    color: var(--sh-alert);
  }
</style>
