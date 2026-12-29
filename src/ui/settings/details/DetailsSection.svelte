<!-- my-details PRD §6: the details as an editable list; a field saves when it is left. -->
<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { shownDetails } from "@/service/contract/details";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { canWrite } from "@/ui/shared/can-write";
  import Section from "@/ui/kit/Section.svelte";
  import { getServices } from "@/ui/shared/services";
  import DetailRow from "./DetailRow.svelte";
  import { createDetailsList, type Leave } from "./details-list.svelte";
  import type { DetailRow as Row } from "./detail-row.svelte";

  type Props = {
    snapshot: TrackerSnapshot;
    /** The address asks for this section (my-details HLD D9). */
    reveal?: boolean;
    /** The section is on screen and has the focus. */
    onrevealed?: () => void;
  };
  let { snapshot, reveal = false, onrevealed }: Props = $props();
  const { rpc, snapshots } = getServices();
  const HEADING = "section-my-details";

  const writable = $derived(canWrite(snapshot));
  const details = $derived(shownDetails(snapshot));
  const ctl = createDetailsList({
    change: (c) => rpc("tracker.changeDetail", c),
    undoRemove: (token) => rpc("tracker.undoRemoveDetail", { token }),
    read: () => snapshots.read(),
    load: () => rpc("tracker.load", undefined),
    ack: (ids) => {
      rpc("tracker.ackFailed", { ids }).catch(() => {});
    },
    newToken: () => crypto.randomUUID(),
  });
  $effect.pre(() => {
    const s = snapshot;
    untrack(() => ctl.sync(s));
  });

  $effect(() => {
    if (!reveal) return;
    void tick().then(() => {
      const heading = document.getElementById(HEADING);
      heading?.scrollIntoView({ block: "start" });
      heading?.focus({ preventScroll: true });
      onrevealed?.();
    });
  });

  // Leaving a field may add an error line or take an empty row away. While the main
  // button is down that would move the control under it and the click would miss.
  // Its end can go unheard, as a context menu takes it: a menu or a key ends the press too.
  let pressed = false;
  let held: (() => void)[] = [];
  function release() {
    pressed = false;
    const run = held;
    held = [];
    for (const fn of run) fn();
  }
  const press = (e: PointerEvent) => {
    release();
    pressed = e.button === 0;
  };
  const lift = () => setTimeout(release); // after the click

  function leave(row: Row, how: () => Leave) {
    const commit = () => ctl.commit(row, how());
    if (pressed) held.push(commit);
    else commit();
  }

  const focusName = (row: Row) =>
    document.getElementById(`detail-${row.id}-name`)?.focus();

  async function add() {
    const row = ctl.add();
    await tick();
    focusName(row);
  }

  let undoButton = $state<HTMLButtonElement>();
  let addButton = $state<HTMLButtonElement>();
  async function remove(row: Row) {
    release(); // text left before the click is the older change: it must not end this Undo
    ctl.remove(row);
    await tick();
    (undoButton ?? addButton)?.focus();
  }

  async function undo() {
    const row = ctl.undo();
    await tick();
    if (row) focusName(row);
  }

  const flush = () => ctl.flush();
  onDestroy(() => ctl.close());
</script>

<svelte:window
  onpointerdowncapture={press}
  onpointerupcapture={lift}
  onpointercancelcapture={lift}
  oncontextmenucapture={release}
  onkeydowncapture={release}
  onpagehide={flush}
/>

<Section
  title="My details"
  id={HEADING}
  focusable
  description={[
    "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
  ]}
>
  {#if details === null}
    <p class="muted">Your details show here once the tracker can be read.</p>
  {:else if writable}
    <div class="grid">
      <div class="heads" aria-hidden="true">
        <span>Name</span>
        <span>Value</span>
      </div>
      <ul>
        {#each ctl.rows as row (row.id)}
          <DetailRow
            {row}
            oninput={(field, text) => ctl.type(row, field, text)}
            onleave={(how) => leave(row, how)}
            onremove={() => void remove(row)}
          />
        {/each}
      </ul>
    </div>
    <button bind:this={addButton} type="button" class="add" onclick={add}>
      Add a detail
    </button>
  {:else}
    <div class="grid plain">
      <div class="heads">
        <span>Name</span>
        <span>Value</span>
      </div>
      <ul>
        {#each details as d (d.name)}
          <li>
            <span class="name">{d.name}</span>
            {#if d.value}
              <span class="value">{d.value}</span>
            {:else}
              <span class="muted">Not set</span>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  <div class="outcome">
    <p role="status">{ctl.message}</p>
    {#if ctl.canUndo && writable}
      <button bind:this={undoButton} type="button" class="undo" onclick={undo}>
        Undo
      </button>
    {/if}
  </div>
  <p role="alert">{ctl.problem}</p>
</Section>

<style>
  .grid,
  ul {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) auto;
    gap: var(--sh-space-2);
  }
  .heads,
  ul {
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .heads {
    display: grid;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: subgrid;
    grid-column: 1 / -1;
    padding: var(--sh-space-1) 0;
  }
  .plain span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .add {
    margin-top: var(--sh-space-3);
  }
  /* As tall with a message as without: a text that comes or goes moves nothing below. */
  .outcome {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    min-height: var(--sh-control);
  }
  .outcome p {
    margin: 0;
  }
  .undo {
    min-height: 0;
    padding: var(--sh-space-1);
    border: 0;
    background: none;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
