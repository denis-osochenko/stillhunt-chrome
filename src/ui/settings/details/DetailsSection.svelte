<!-- my-details HLD §7.2: the saved details, edited in place; plain text on a tracker that cannot be written. -->
<script lang="ts">
  import { tick } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { shownDetails } from "@/tracker/details";
  import { fold } from "@/tracker/keys";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import DetailRow from "./DetailRow.svelte";
  import { createDetailsList } from "./details-list.svelte";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();
  const list = createDetailsList({ rpc, snapshot: () => snapshot });
  const writable = $derived(canWrite(snapshot));
  // The plain-text list shows the tracker's copy: the rows hold typed text that was never saved.
  const stored = $derived(shownDetails(snapshot) ?? []);

  let addButton = $state<HTMLButtonElement>();
  let undoButton = $state<HTMLButtonElement>();

  const byId = (id: string) => document.getElementById(id);
  /** Only when the control that had focus is gone: the user may have moved on. */
  const focusLost = () =>
    document.activeElement === null || document.activeElement === document.body;

  async function add() {
    const id = list.add();
    await tick();
    byId(`detail-name-${id}`)?.focus();
  }

  async function remove(id: number) {
    const done = list.remove(id);
    await tick();
    // The row is gone at once; Undo comes with the answer.
    addButton?.focus();
    await done;
    await tick();
    if (!focusLost() && document.activeElement !== addButton) return;
    (byId(`detail-remove-${id}`) ?? undoButton ?? addButton)?.focus();
  }

  async function undoRemove() {
    const id = await list.undoRemove();
    await tick();
    if (!focusLost()) return;
    // A failed Undo is offered again, where the user was.
    if (id === null) undoButton?.focus();
    else byId(`detail-name-${id}`)?.focus();
  }
</script>

<Section
  title="My details"
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
  note="Kept in the My details tab of your sheet, so anyone you share the sheet with can read them."
  focusable
>
  <div class="details">
    {#if list.rows === undefined}
      <p class="muted">Your details show once the tracker has been read.</p>
    {:else if !writable}
      <dl>
        {#each stored as d (fold(d.name))}
          <dt>{d.name}</dt>
          <dd class:muted={d.value.trim() === ""}>
            {d.value.trim() === "" ? "Not set" : d.value}
          </dd>
        {/each}
      </dl>
    {:else}
      <!-- Each field has its own name, so the headings are for the eye. -->
      <div class="columns" aria-hidden="true">
        <span>Name</span>
        <span>Value</span>
      </div>
      {#each list.rows as row (row.id)}
        <DetailRow
          {row}
          oninput={(field, text) => list.input(row.id, field, text)}
          oncommit={(field) => void list.commit(row.id, field)}
          onleave={() => list.leave(row.id)}
          onremove={() => void remove(row.id)}
        />
      {/each}
      <div>
        <button bind:this={addButton} type="button" onclick={() => void add()}>
          Add a detail
        </button>
      </div>
    {/if}
    <!-- Always in the page: a change refused for a view-only file must still say so. -->
    <div class="line">
      <p role="status">{list.message}</p>
      {#if list.undo && writable}
        <button
          bind:this={undoButton}
          type="button"
          class="link"
          onclick={() => void undoRemove()}
        >
          Undo
        </button>
      {/if}
    </div>
  </div>
</Section>

<style>
  .details {
    --details-columns: 160px minmax(0, 1fr) var(--sh-control);
    display: grid;
    gap: var(--sh-space-2);
  }
  .columns {
    display: grid;
    grid-template-columns: var(--details-columns);
    gap: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  p {
    margin: 0;
  }
  dl {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: var(--sh-space-2);
    margin: 0;
  }
  dt {
    font-weight: var(--sh-weight-semibold);
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
  }
</style>
