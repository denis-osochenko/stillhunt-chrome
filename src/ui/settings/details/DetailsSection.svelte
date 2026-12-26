<!-- Settings, My details: the list of names and values and its messages (my-details PRD §6, HLD §7). -->
<script lang="ts">
  import { tick } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { getServices } from "@/ui/shared/services";
  import { createDetails, type FocusTarget } from "./controller.svelte";
  import DetailRow from "./DetailRow.svelte";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc, snapshots } = getServices();

  let root = $state<HTMLElement>();
  const details = createDetails({
    rpc,
    snapshot: () => snapshot,
    readSnapshot: snapshots.read,
    focus: (target) => void focusOn(target),
  });
  const writable = $derived(canWrite(snapshot));

  // A row or an error that appears or goes must not move the button being
  // clicked: while a pointer is down, leaving waits until just after the click.
  let pointerDown = false;
  let left: (() => void)[] = [];

  function afterPress(act: () => void): void {
    if (pointerDown) left.push(act);
    else act();
  }

  function runLeft(): void {
    const run = left;
    left = [];
    for (const act of run) act();
  }

  function released(): void {
    pointerDown = false;
    if (left.length > 0) setTimeout(runLeft, 0);
  }

  /** The field left by this click is saved first: sent after the removal, it would end Undo. */
  function remove(id: number): void {
    runLeft();
    details.remove(id);
  }

  async function focusOn(target: FocusTarget): Promise<void> {
    await tick();
    // Not away from a control the user has moved to since.
    const active = document.activeElement;
    if (target.kind !== "field" && active && active !== document.body) return;
    const selector =
      target.kind === "undo"
        ? ".undo"
        : target.kind === "field"
          ? `[data-row="${target.id}"] [data-field="${target.field}"]`
          : `[data-row="${target.id}"] .remove`;
    root?.querySelector<HTMLElement>(selector)?.focus();
  }
</script>

<svelte:window
  onpointerdowncapture={(e) => (pointerDown = e.button === 0)}
  onpointerupcapture={released}
  onpointercancelcapture={released}
  oncontextmenucapture={released}
/>

<Section
  title="My details"
  description={[
    "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
  ]}
  focusable
>
  <div bind:this={root}>
    {#if !details.known}
      <p class="muted">Your details appear here once the tracker has loaded.</p>
    {:else if writable}
      <div class="columns" aria-hidden="true">
        <span>Name</span>
        <span>Value</span>
      </div>
      <ul>
        {#each details.rows as row (row.id)}
          <DetailRow
            {row}
            onType={(field, text) => details.type(row.id, field, text)}
            onCommit={(field, how) => details.commit(row.id, field, how)}
            onRemove={() => remove(row.id)}
            {afterPress}
          />
        {/each}
      </ul>
      <button type="button" onclick={details.add}>Add a detail</button>
    {:else}
      <dl>
        {#each details.rows as { id, saved } (id)}
          {#if saved}
            <dt>{saved.name}</dt>
            <dd class={{ muted: saved.value === "" }}>
              {saved.value || "Not set"}
            </dd>
          {/if}
        {/each}
      </dl>
    {/if}
    <div class="message">
      <p role="status">{details.message}</p>
      {#if writable && details.undoable}
        <button type="button" class="undo" onclick={details.undo}>Undo</button>
      {/if}
    </div>
  </div>
</Section>

<style>
  .columns {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-2);
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    list-style: none;
    margin: 0 0 var(--sh-space-3);
    padding: 0;
  }
  dl {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr);
    gap: var(--sh-space-2);
    margin: 0;
  }
  dt {
    color: var(--sh-label);
    font-weight: var(--sh-weight-semibold);
  }
  dt,
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .message {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    margin-top: var(--sh-space-3);
  }
  .message p {
    margin: 0;
  }
</style>
