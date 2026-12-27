<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { DETAILS_TITLE } from "@/tracker/details";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { shownDetails } from "@/ui/shared/details";
  import { getServices } from "@/ui/shared/services";
  import { createDetailsEditor, type Field } from "./details-editor.svelte";
  import DetailRow from "./DetailRow.svelte";

  // my-details HLD §7: the My details tab, one row per detail.
  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();
  const writable = $derived(snapshot.schema !== null && canWrite(snapshot));

  let addButton = $state<HTMLButtonElement>();
  let undoButton = $state<HTMLButtonElement>();

  async function focus(
    target: { row: number; field: Field } | "undo" | "add",
    ifLost = false,
  ) {
    await tick();
    const active = document.activeElement;
    if (ifLost && active !== null && active !== document.body) return;
    const element =
      target === "undo"
        ? undoButton
        : target === "add"
          ? addButton
          : document.getElementById(`detail-${target.field}-${target.row}`);
    element?.focus();
  }

  const editor = createDetailsEditor({
    rpc,
    snapshot: () => snapshot,
    focus: (target, ifLost) => void focus(target, ifLost),
  });

  // Leaving a field may show an error or drop an empty row. While the mouse button is down that would
  // move the control under the pointer and lose the click, so it waits for the click.
  let pressed = false;
  let waiting: Array<{ row: number; leave: () => void }> = [];
  function runWaiting() {
    const due = waiting;
    waiting = [];
    for (const { leave } of due) leave();
  }
  function released() {
    pressed = false;
    runWaiting();
  }

  function remove(id: number) {
    // The text goes with its row. Another row's edit comes first: after the removal it would end Undo.
    waiting = waiting.filter((w) => w.row !== id);
    runWaiting();
    editor.remove(id);
  }

  function onfocusout(e: FocusEvent, id: number) {
    const row = e.currentTarget as HTMLElement;
    // The window losing focus is not leaving the row.
    const leave = (to: EventTarget | null) =>
      editor.leave(id, document.hasFocus() && !row.contains(to as Node | null));
    if (pressed)
      waiting.push({ row: id, leave: () => leave(document.activeElement) });
    else leave(e.relatedTarget);
  }

  onMount(() => () => {
    released();
    editor.leaveAll();
  });
</script>

<svelte:window
  onpointerdowncapture={() => (pressed = true)}
  onpointerupcapture={() => setTimeout(released)}
  onpointercancelcapture={released}
  onpagehide={() => editor.leaveAll()}
/>

<Section
  title={DETAILS_TITLE}
  description={[
    "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
  ]}
  focusable
>
  {#if snapshot.schema === null}
    <p class="muted">Your details show here once the tracker has loaded.</p>
  {:else if writable}
    <div class="heads" class:none={editor.rows.length === 0} aria-hidden="true">
      <span>Name</span>
      <span>Value</span>
    </div>
    <ul>
      {#each editor.rows as row (row.id)}
        <li onfocusout={(e) => onfocusout(e, row.id)}>
          <DetailRow
            {row}
            ontype={(field, text) => editor.type(row.id, field, text)}
            onenter={() => editor.commit(row.id)}
            onremove={() => remove(row.id)}
          />
        </li>
      {/each}
    </ul>
  {:else}
    {@const details = shownDetails(snapshot)}
    <div class="heads" class:none={details.length === 0} aria-hidden="true">
      <span>Name</span>
      <span>Value</span>
    </div>
    <ul class="plain">
      {#each details as d (d.name)}
        <li>
          <span>{d.name}</span>
          <span class:muted={d.value === ""}>{d.value || "Not set"}</span>
        </li>
      {/each}
    </ul>
  {/if}
  <!-- Also on a read-only tracker: a refused change may be what found out that it is one. -->
  <div class="foot" class:bare={!writable && editor.message === ""}>
    {#if writable}
      <button type="button" bind:this={addButton} onclick={editor.add}>
        Add a detail
      </button>
    {/if}
    <p role="status">{editor.message}</p>
    {#if writable && editor.canUndo}
      <button
        type="button"
        class="link"
        bind:this={undoButton}
        onclick={editor.undo}
      >
        Undo
      </button>
    {/if}
  </div>
</Section>

<style>
  .heads,
  .plain li {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: var(--sh-space-2);
  }
  .heads {
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .heads.none {
    display: none;
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .plain span {
    overflow-wrap: anywhere;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-3);
    margin-top: var(--sh-space-4);
  }
  .foot.bare {
    margin-top: 0;
  }
  p {
    margin: 0;
  }
  .foot .link {
    /* A larger target than the text, as tall as the line. */
    padding: var(--sh-space-1) var(--sh-space-2);
    margin: 0 calc(-1 * var(--sh-space-2));
  }
</style>
