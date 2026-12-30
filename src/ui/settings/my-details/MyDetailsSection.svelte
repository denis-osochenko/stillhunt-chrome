<!-- Settings, My details: names and values the popup copies (my-details PRD §6, HLD §9). -->
<script lang="ts">
  import { tick } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { DETAILS_TITLE } from "@/tracker/details";
  import { wordsFor } from "@/ui/storage/words";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import { shownDetails } from "@/ui/shared/shown-details";
  import {
    createDetailsController,
    type FocusTarget,
  } from "./controller.svelte";
  import DetailRow from "./DetailRow.svelte";
  import { DESCRIPTION, NOT_SET } from "./detail-text";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();
  const writable = $derived(canWrite(snapshot));

  let list = $state<HTMLElement>();
  let addButton = $state<HTMLElement>();
  let undoButton = $state<HTMLElement>();

  async function focus(to: FocusTarget, ifOnUndo = false): Promise<void> {
    if (ifOnUndo && document.activeElement !== undoButton) return;
    await tick();
    const target =
      to.at === "add"
        ? addButton
        : to.at === "undo"
          ? undoButton
          : list?.querySelector<HTMLElement>(`[data-row="${to.id}"]`);
    target?.focus();
  }

  const ctl = createDetailsController({
    rpc,
    snapshot: () => snapshot,
    focus: (to, ifOnUndo) => void focus(to, ifOnUndo),
  });
  // The click comes after the pointer is up; only then may the rows move.
  const pointerUp = () => setTimeout(() => ctl.pointer(false));
  /** Closing the page does not leave the field by itself. */
  function leaveField(): void {
    const field = document.activeElement;
    if (field instanceof HTMLElement && list?.contains(field)) field.blur();
  }
</script>

<svelte:window
  onpointerdowncapture={() => ctl.pointer(true)}
  onpointerup={pointerUp}
  onpointercancel={pointerUp}
  oncontextmenu={pointerUp}
  onpagehide={leaveField}
/>

<Section
  title={DETAILS_TITLE}
  description={[DESCRIPTION, wordsFor(snapshot.backend).detailsNote]}
>
  {#if writable}
    {#if ctl.rows.length > 0}
      <div class="heads" aria-hidden="true">
        <span>Name</span><span>Value</span>
      </div>
    {/if}
    <ul bind:this={list}>
      {#each ctl.rows as row (row.id)}
        <DetailRow
          {row}
          ontype={(field, text) => ctl.type(row.id, field, text)}
          onenter={() => ctl.enter(row.id)}
          onleave={(field, how) => ctl.leave(row.id, field, how)}
          onremove={() => ctl.remove(row.id)}
        />
      {/each}
    </ul>
    <button type="button" bind:this={addButton} onclick={ctl.add}>
      Add a detail
    </button>
  {:else}
    <table>
      <thead>
        <tr><th scope="col">Name</th><th scope="col">Value</th></tr>
      </thead>
      <tbody>
        {#each shownDetails(snapshot) as d (d.name)}
          <tr>
            <td>{d.name}</td>
            <td class:unset={d.value === ""}>{d.value || NOT_SET}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  <!-- As tall as a line when empty, so a message moves nothing. -->
  <div class="line">
    <p role="status">{ctl.status}</p>
    {#if writable && ctl.canUndo}
      <button
        class="link"
        type="button"
        bind:this={undoButton}
        onclick={ctl.undo}
      >
        Undo
      </button>
    {/if}
  </div>
</Section>

<style>
  .heads {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    column-gap: var(--sh-space-2);
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ul {
    display: grid;
    gap: var(--sh-space-2);
    margin: 0 0 var(--sh-space-3);
    padding: 0;
    list-style: none;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  th {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  th:first-child {
    width: 160px;
  }
  th,
  td {
    padding: var(--sh-space-2) var(--sh-space-2) var(--sh-space-2) 0;
    border-bottom: 1px solid var(--sh-line);
    text-align: left;
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  td {
    white-space: pre-line;
  }
  .unset {
    color: var(--sh-muted);
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: var(--sh-space-3);
    min-height: calc(var(--sh-text-sm) * var(--sh-leading));
    margin-top: var(--sh-space-3);
  }
  .line p {
    margin: 0;
  }
</style>
