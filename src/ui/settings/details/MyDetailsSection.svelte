<!-- my-details HLD §6: the details kept in the sheet's My details tab, edited in place. -->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { DETAILS_TITLE, PREDEFINED_DETAILS } from "@/tracker/details";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import { createMyDetails } from "./controller.svelte";
  import type { Row } from "./detail-row.svelte";
  import DetailFields from "./DetailFields.svelte";

  let { snapshot }: { snapshot: TrackerSnapshot } = $props();
  const { rpc, snapshots } = getServices();
  const ctl = createMyDetails({ rpc, read: snapshots.read });
  $effect.pre(() => {
    const s = snapshot;
    untrack(() => ctl.take(s));
  });

  const writable = $derived(canWrite(snapshot));
  let list = $state<HTMLUListElement>();
  let foot = $state<HTMLDivElement>();
  let undoButton = $state<HTMLButtonElement>();

  /** Focus fell to the page: the control that had it is gone. */
  const focusLost = () =>
    document.activeElement === null || document.activeElement === document.body;

  // The remove button went with its row, so its focus goes to Undo.
  $effect(() => {
    if (undoButton && focusLost()) undoButton.focus();
  });

  async function focusName(row: Row | null) {
    await tick();
    list
      ?.querySelector<HTMLInputElement>(`[data-row="${row?.id}"] input`)
      ?.focus();
  }

  /** A blank new row goes when focus leaves it; not for the buttons below, which would move away under the pointer. */
  function left(to: EventTarget | null): "leave" | "move" {
    if (!document.hasFocus()) return "move";
    return to instanceof Node && foot?.contains(to) ? "move" : "leave";
  }

  function onfootleave(e: FocusEvent) {
    const to = e.relatedTarget;
    if (!document.hasFocus()) return;
    if (to instanceof Element && foot?.contains(to)) return;
    const row = to instanceof Element ? to.closest("[data-row]") : null;
    ctl.dropBlank(Number(row?.getAttribute("data-row")));
  }
</script>

{#snippet headings()}
  <!-- For the eyes: every field and list item carries its own name. -->
  <div class="row headings" aria-hidden="true">
    <span>Name</span><span>Value</span>
  </div>
{/snippet}

<Section
  title={DETAILS_TITLE}
  linked
  description="Save what you paste often and copy it from the popup. A detail without a value stays out of the popup."
  note="Kept in the My details tab of your sheet, so anyone you share the sheet with can read them."
>
  {#if !writable}
    {@const details = snapshot.schema?.details ?? PREDEFINED_DETAILS}
    {#if snapshot.schema && details.length > 0}
      {@render headings()}
      <dl>
        {#each details as d (d.name)}
          <div class="row plain">
            <dt>{d.name}</dt>
            <dd class:unset={d.value === ""}>
              {d.value === "" ? "Not set" : d.value}
            </dd>
          </div>
        {/each}
      </dl>
    {/if}
  {:else if snapshot.schema}
    {#if ctl.rows.length > 0}
      {@render headings()}
    {/if}
    <ul bind:this={list}>
      {#each ctl.rows as row (row.id)}
        <li data-row={row.id}>
          <DetailFields
            {row}
            oncommit={(reason, to) =>
              ctl.commit(row, reason === "leave" ? left(to) : reason)}
            onremove={() => ctl.remove(row)}
          />
        </li>
      {/each}
    </ul>
  {/if}
  <!-- Outside the branches: a refusal can turn the tracker view-only. -->
  <div class="foot" bind:this={foot} onfocusout={onfootleave}>
    {#if writable && snapshot.schema}
      <button type="button" onclick={() => void focusName(ctl.add())}>
        Add a detail
      </button>
    {/if}
    <div class="outcome">
      <p role="status">{ctl.message}</p>
      {#if writable && ctl.canUndo}
        <button
          type="button"
          class="link"
          bind:this={undoButton}
          onclick={() => void focusName(ctl.undo())}
        >
          Undo
        </button>
      {/if}
    </div>
  </div>
</Section>

<style>
  ul,
  dl {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    margin-bottom: var(--sh-space-2);
  }
  /* The columns of DetailFields.svelte: name, value, remove button. */
  .row {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-2);
  }
  .headings {
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .plain {
    padding: var(--sh-space-2) 0;
    border-bottom: 1px solid var(--sh-line);
    grid-template-columns: 160px minmax(0, 1fr);
  }
  dt,
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  dt {
    font-weight: var(--sh-weight-semibold);
  }
  .unset {
    color: var(--sh-muted);
  }
  .foot {
    margin-top: var(--sh-space-3);
  }
  /* The line keeps its height, so a message moves nothing below it. */
  .outcome {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sh-space-2);
    min-height: calc(var(--sh-text-sm) * var(--sh-leading));
    margin-top: var(--sh-space-3);
  }
  .outcome p {
    margin: 0;
  }
</style>
