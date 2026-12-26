<!-- Settings → My details (PRD §6): the list, saved field by field. Rules live in the controller. -->
<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import { createDetails } from "./controller.svelte";
  import DetailRow from "./DetailRow.svelte";

  let {
    snapshot,
    focusRequested = false,
    onFocused,
  }: {
    snapshot: TrackerSnapshot;
    /** The page was asked to show this section (popup Edit or Add). */
    focusRequested?: boolean;
    onFocused?: () => void;
  } = $props();
  const { rpc } = getServices();

  const ctl = createDetails(rpc, () => snapshot);
  const writable = $derived(canWrite(snapshot));
  let list = $state<HTMLDivElement>();
  let undoButton = $state<HTMLButtonElement>();

  $effect(() => {
    void snapshot;
    untrack(() => ctl.snapshotChanged());
  });

  // What moves the layout waits for the pointer to lift, so a click lands where it was aimed.
  let pressed = false;
  let held: (() => void)[] = [];
  const whenReleased = (run: () => void) => {
    if (pressed) held.push(run);
    else run();
  };
  function release() {
    pressed = false;
    const due = held;
    held = [];
    // After the click that this release makes.
    if (due.length > 0) setTimeout(() => due.forEach((run) => run()));
  }

  async function add() {
    const id = ctl.add();
    await tick();
    rowElement(id)?.querySelector("input")?.focus();
  }

  const rowElement = (id: number) =>
    list?.querySelector<HTMLElement>(`[data-row="${id}"]`);

  /** Focus left the row; a click held meanwhile may have put it back (Add). */
  function leave(id: number) {
    if (!rowElement(id)?.contains(document.activeElement)) ctl.leave(id);
  }

  async function remove(id: number) {
    ctl.remove(id);
    await tick();
    undoButton?.focus();
  }

  const HEADING = "section-my-details";

  /** Below the fixed header, with keyboard focus on the heading. */
  async function show() {
    await tick();
    const heading = document.getElementById(HEADING);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
    // Late web fonts move what is above.
    await document.fonts?.ready;
    heading?.scrollIntoView({ block: "start" });
    onFocused?.();
  }

  $effect(() => {
    if (focusRequested) untrack(() => void show());
  });

  onMount(() => () => ctl.flush());
</script>

<svelte:window
  onpointerdown={() => (pressed = true)}
  onpointerup={release}
  onpointercancel={release}
  onpagehide={() => ctl.flush()}
/>

<Section
  title="My details"
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
  note="Kept in the My details tab of your sheet, so anyone you share the sheet with can read them."
  focusable
>
  <div class="details" class:plain={!writable} bind:this={list}>
    {#if ctl.rows.length > 0}
      <div class="columns" aria-hidden="true">
        <span>Name</span><span>Value</span>
      </div>
    {/if}
    {#each ctl.rows as row (row.id)}
      <DetailRow
        {row}
        {writable}
        ontype={(field, text) => ctl.type(row.id, field, text)}
        oncommit={(field, enter) =>
          whenReleased(() => ctl.commit(row.id, field, enter))}
        onremove={() => void remove(row.id)}
        onleave={() => whenReleased(() => leave(row.id))}
      />
    {/each}
  </div>

  <div class="outcome">
    <p role="status">{ctl.message}</p>
    {#if ctl.canUndo && writable}
      <button
        type="button"
        bind:this={undoButton}
        onclick={() => void ctl.undo()}
      >
        Undo
      </button>
    {/if}
  </div>
  <p class="note" role="status">{ctl.note}</p>

  {#if writable}
    <button type="button" onclick={() => void add()}>Add a detail</button>
  {/if}
</Section>

<style>
  .details {
    --detail-columns: 160px minmax(0, 1fr) var(--sh-control);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
  .details.plain {
    --detail-columns: 160px minmax(0, 1fr);
  }
  .columns {
    display: grid;
    grid-template-columns: var(--detail-columns);
    column-gap: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  /* A narrow phone-like window: the name gives way first. */
  @media (max-width: 479px) {
    .details,
    .details.plain {
      --detail-columns: minmax(0, 2fr) minmax(0, 3fr) var(--sh-control);
    }
    .details.plain {
      --detail-columns: minmax(0, 2fr) minmax(0, 3fr);
    }
  }
  /* As tall empty as with Undo: nothing below jumps. */
  .outcome {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sh-space-3);
    min-height: var(--sh-control);
    margin: var(--sh-space-2) 0;
  }
  .outcome p,
  .note {
    margin: 0;
    font-size: var(--sh-text-sm);
  }
  .note {
    margin-bottom: var(--sh-space-2);
  }
</style>
