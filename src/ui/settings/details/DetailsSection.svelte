<!-- my-details HLD §6: the My details section of Settings: the list the popup's band copies from. -->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { detailsOrDefault } from "@/tracker/details";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import DetailRow from "./DetailRow.svelte";
  import { createDetailsEditor } from "./editor.svelte";

  type Props = {
    snapshot: TrackerSnapshot;
    /** The id of the section's heading: the page scrolls to it and focuses it when asked. */
    headingId: string;
  };
  let { snapshot, headingId }: Props = $props();
  const { rpc } = getServices();

  // add-page HLD §4.3: no write controls on a view-only tracker.
  const writable = $derived(canWrite(snapshot));
  const plain = $derived(detailsOrDefault(snapshot.details));
  const editor = createDetailsEditor({ rpc, snapshot: () => snapshot });
  // Every new copy of the tracker is offered to the editor, which keeps what is being typed.
  $effect.pre(() => {
    void snapshot.details;
    void snapshot.pendingWrites;
    untrack(() => editor.sync());
  });

  let list = $state<HTMLUListElement>();
  let addButton = $state<HTMLButtonElement>();
  let undoButton = $state<HTMLButtonElement>();

  async function focusName(key: number): Promise<void> {
    await tick();
    list
      ?.querySelector<HTMLInputElement>(`[data-detail="${key}"] input`)
      ?.focus();
  }
  async function add(): Promise<void> {
    await focusName(editor.add());
  }
  async function remove(key: number): Promise<void> {
    const offered = await editor.remove(key);
    await tick();
    // The row and its button are gone: focus goes to Undo, or to the next thing to do.
    (offered ? undoButton : addButton)?.focus();
  }
  async function undo(): Promise<void> {
    const key = await editor.undo();
    if (key !== null) return focusName(key);
    // Undo did not go through and is offered again: the button was replaced, so focus goes back to it.
    await tick();
    undoButton?.focus();
  }
</script>

<Section
  title="My details"
  id={headingId}
  focusable
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
  more="Kept in the My details tab of your sheet, so anyone you share the sheet with can read them."
>
  <div class="details">
    {#if writable}
      <div class="heads" aria-hidden="true">
        <span>Name</span>
        <span>Value</span>
      </div>
      <ul bind:this={list}>
        {#each editor.rows as row (row.key)}
          <DetailRow
            {row}
            ontype={(field, text) => editor.type(row.key, field, text)}
            oncommit={(o) => void editor.commit(row.key, o)}
            onremove={() => void remove(row.key)}
          />
        {/each}
      </ul>
    {:else}
      <div class="heads" aria-hidden="true">
        <span>Name</span>
        <span>Value</span>
      </div>
      <dl>
        {#each plain as detail (detail.name)}
          <div class="pair">
            <dt>{detail.name}</dt>
            {#if detail.value === ""}
              <dd class="muted">Not set</dd>
            {:else}
              <dd>{detail.value}</dd>
            {/if}
          </div>
        {/each}
      </dl>
    {/if}
    <!-- Outside the write controls: a refusal that turns the tracker view-only must still be said (PRD §6). -->
    <div class="foot">
      {#if writable}
        <button type="button" bind:this={addButton} onclick={() => void add()}>
          Add a detail
        </button>
      {/if}
      <div class="line">
        <p role="status">{editor.message}</p>
        {#if writable && editor.undoable !== null}
          <button
            type="button"
            class="link"
            bind:this={undoButton}
            onclick={() => void undo()}
          >
            Undo
          </button>
        {/if}
      </div>
    </div>
  </div>
</Section>

<style>
  .details {
    /* Name is 160px and gives way on a narrow page; Value takes the free width. */
    --detail-columns: minmax(0, 160px) minmax(0, 1fr) var(--sh-control);
  }
  .heads,
  .pair {
    display: grid;
    grid-template-columns: var(--detail-columns);
    gap: var(--sh-space-2);
  }
  .heads {
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-muted);
  }
  ul,
  dl {
    margin: 0;
    padding: 0;
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-3) var(--sh-space-4);
    margin-top: var(--sh-space-4);
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: var(--sh-space-2);
    min-width: 0;
  }
  .line p {
    margin: 0;
  }
  .pair {
    padding: var(--sh-space-2) 0;
    border-top: 1px solid var(--sh-line);
  }
  dt,
  dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  dt {
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }
</style>
