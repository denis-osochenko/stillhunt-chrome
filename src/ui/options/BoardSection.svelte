<script lang="ts">
  // board HLD §9.2: the column order list and the stale threshold; both are
  // written to the sheet's Settings tab with the whole value at once.
  import type { TrackerSnapshot } from "../../service/snapshot";
  import { fold } from "../../tracker/keys";
  import {
    resolveBoardColumns,
    resolveStaleDays,
    STALE_CHOICES,
    type SettingKey,
  } from "../../tracker/settings";
  import { toneFromColour } from "../../tracker/tone";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import Section from "../kit/Section.svelte";
  import { toneStyle } from "../kit/tone-style";
  import { getServices } from "../services";
  import { describeOutcome } from "./outcome";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();

  // add-page LLD rule 1: write controls only when the tracker is writable.
  const writable = $derived(canWrite(snapshot));
  const schema = $derived(snapshot.schema);
  const categories = $derived(schema?.categories ?? []);
  const order = $derived(schema === null ? [] : resolveBoardColumns(schema));
  const stale = $derived(resolveStaleDays(schema));
  const staleOptions = $derived(
    (STALE_CHOICES as readonly number[]).includes(stale.days)
      ? [...STALE_CHOICES]
      : [...STALE_CHOICES, stale.days].sort((a, b) => a - b),
  );

  // A pick shows until the write fails or the next snapshot loads (add-page HLD §8).
  let picked = $state<Partial<Record<SettingKey, string>>>({});
  const names = $derived(
    picked.boardColumns === undefined
      ? order
      : picked.boardColumns.split(",").map((n) => n.trim()),
  );
  const staleValue = $derived(picked.staleDays ?? String(stale.days));
  $effect.pre(() => {
    void snapshot.loadedAt;
    void snapshot.source?.id;
    void snapshot.schema?.settings?.boardColumns;
    void snapshot.schema?.settings?.staleDays;
    picked = {};
  });

  let busy = $state(false);
  let message = $state("");

  async function save(key: SettingKey, value: string) {
    if (busy) return;
    busy = true;
    message = "";
    picked = { ...picked, [key]: value };
    let kept = false;
    try {
      const out = await rpc("tracker.setSetting", { key, value });
      message = describeOutcome(out) ?? "";
      // A queued change stays picked until the next successful load shows the sheet's value.
      kept = out.status !== "failed";
    } catch (e) {
      message = describeError(e).message;
    } finally {
      busy = false;
      if (!kept) picked = { ...picked, [key]: undefined };
    }
  }

  function move(from: number, to: number) {
    if (busy || from === to || to < 0 || to >= names.length) return;
    const next = [...names];
    const [name] = next.splice(from, 1);
    if (name === undefined) return;
    next.splice(to, 0, name);
    void save("boardColumns", next.join(", "));
  }

  // Native drag of rows (board HLD §9.2): the dragged row lands at the drop row.
  let dragFrom = $state(-1);
  function onDragStart(i: number, e: DragEvent) {
    dragFrom = i;
    e.dataTransfer?.setData("text/plain", String(i));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }
  function onDragOver(e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
  }
  function onDrop(i: number, e: DragEvent) {
    e.preventDefault();
    const from = dragFrom;
    dragFrom = -1;
    if (from >= 0) move(from, i);
  }

  const toneOf = (name: string) => {
    const cat = categories.find((c) => fold(c.name) === fold(name));
    return cat === undefined ? null : toneFromColour(cat.color);
  };
</script>

<Section
  title="Board"
  description="Column order and when a job needs a nudge. Saved in your sheet."
>
  {#if writable}
    <div class="fields">
      <div class="field wide">
        <span class="flabel" id="board-order-label">Column order</span>
        <ul
          class="order"
          aria-labelledby="board-order-label"
          aria-describedby="board-order-hint"
        >
          {#each names as name, i (name)}
            <li
              class="orow"
              class:dragging={dragFrom === i}
              draggable={!busy}
              ondragstart={(e) => onDragStart(i, e)}
              ondragover={onDragOver}
              ondrop={(e) => onDrop(i, e)}
              ondragend={() => (dragFrom = -1)}
            >
              <span class="grip" aria-hidden="true">⋮⋮</span>
              <span
                class="swatch sh-dot"
                aria-hidden="true"
                style={toneStyle(toneOf(name))}
              ></span>
              <span class="name">{name}</span>
              {#if i === names.length - 1}
                <span class="tag">Done column</span>
              {/if}
              <span class="ud">
                <button
                  type="button"
                  aria-label={`Move ${name} up`}
                  disabled={i === 0 || busy}
                  onclick={() => move(i, i - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move ${name} down`}
                  disabled={i === names.length - 1 || busy}
                  onclick={() => move(i, i + 1)}
                >
                  ↓
                </button>
              </span>
            </li>
          {/each}
        </ul>
        <p class="muted" id="board-order-hint">
          The last column is your done column: it starts folded on the board,
          and its jobs are never marked stale.
        </p>
      </div>
      <div class="field">
        <label for="stale-days">Mark a job stale after</label>
        <select
          id="stale-days"
          disabled={busy}
          value={staleValue}
          onchange={(e) => void save("staleDays", e.currentTarget.value)}
        >
          {#each staleOptions as n (n)}
            <option value={String(n)}>{n} days</option>
          {/each}
        </select>
      </div>
    </div>
  {:else}
    <p>Column order: {names.join(", ")}</p>
    <p>Mark a job stale after: {stale.days} days</p>
  {/if}
  {#if stale.invalid !== undefined}
    <p class="muted">
      "{stale.invalid}" in the Settings tab is not a number of days from 1 to
      365; using 14.
    </p>
  {/if}
  <p role="status">{message}</p>
</Section>

<style>
  /* The Adding jobs grid (PreferencesSection): the stale select is as wide as Default status. */
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sh-space-4) var(--sh-space-5);
  }
  @media (max-width: 719px) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .field.wide {
    grid-column: 1 / -1;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
  .flabel,
  .field label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  ul.order {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
  }
  .orow {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    padding: var(--sh-space-2) var(--sh-space-3);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius);
    background: var(--sh-surface);
    cursor: grab;
  }
  .orow.dragging {
    opacity: var(--sh-disabled-opacity);
  }
  .grip {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
    letter-spacing: -2px;
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: var(--sh-radius-sm);
    flex: none;
  }
  .name {
    flex: 1;
    font-size: var(--sh-text-sm);
    color: var(--sh-text);
  }
  .tag {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .ud {
    display: flex;
    gap: var(--sh-space-1);
  }
  .ud button {
    min-width: 28px;
    min-height: 28px;
    padding: 0;
    font-size: var(--sh-text-sm);
  }
  p {
    margin: 0;
  }
  .muted {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
</style>
