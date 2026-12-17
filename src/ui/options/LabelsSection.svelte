<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import { fold } from "../../tracker/keys";
  import { findLabel, validateLabel } from "../../tracker/labels";
  import type { LabelDef } from "../../tracker/types";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import { getServices } from "../services";
  import { describeOutcome } from "./outcome";
  import { countCurrent, countOf } from "./status-counts";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();

  // add-page HLD §8: no Add controls on a view-only tracker.
  const writable = $derived(canWrite(snapshot));
  const categories = $derived(snapshot.schema?.categories ?? []);
  const labels = $derived(snapshot.schema?.labels ?? []);
  const groups = $derived(
    categories.map((c) => ({
      name: c.name,
      color: c.color,
      labels: labels.filter((l) => fold(l.category) === fold(c.name)),
    })),
  );
  // Jobs per status, by each job's current (latest) status.
  const counts = $derived(countCurrent(snapshot.rows));
  // An empty tracker shows no counts at all.
  const hasJobs = $derived(snapshot.rows.length > 0);
  const sum = (ls: readonly LabelDef[]) =>
    ls.reduce((n, l) => n + countOf(counts, l.label), 0);
  const uncategorised = $derived(
    labels.filter(
      (l) => !categories.some((c) => fold(c.name) === fold(l.category)),
    ),
  );

  let name = $state("");
  let chosen = $state<string | null>(null);
  // A pick that was renamed or removed in the sheet falls back to the first category.
  const category = $derived(
    chosen !== null &&
      (chosen === "" || categories.some((c) => c.name === chosen))
      ? chosen
      : (categories[0]?.name ?? ""),
  );
  let error = $state("");
  let message = $state("");
  let busy = $state(false);

  async function send(def: LabelDef): Promise<boolean> {
    busy = true;
    message = "";
    try {
      const out = await rpc("tracker.addLabels", { defs: [def] });
      message = describeOutcome(out) ?? "";
      return out.status !== "failed";
    } catch (e) {
      message = describeError(e).message;
      return false;
    } finally {
      busy = false;
    }
  }

  async function add(e: SubmitEvent) {
    e.preventDefault();
    error = validateLabel(name) ?? "";
    if (!error && findLabel(name, labels))
      error = `"${name.trim()}" already exists.`;
    if (error || busy) return;
    const def: LabelDef = { label: name.trim(), category };
    if (await send(def)) {
      name = "";
    }
  }

  function addUnknown(label: string) {
    void send({ label, category: "" });
  }
</script>

<section>
  <h2>Categories and Statuses</h2>

  {#each groups as g (g.name)}
    <h3 class="category">
      <span class="swatch" aria-hidden="true" style:background-color={g.color}
      ></span><span>{g.name}</span>{#if hasJobs}<span class="count"
          >{sum(g.labels)}</span
        >{/if}
    </h3>
    <ul class="chips">
      {#each g.labels as l (l.label)}
        <li>
          {l.label}
          {#if hasJobs}<span class="count">{countOf(counts, l.label)}</span
            >{/if}
        </li>
      {/each}
    </ul>
  {/each}

  {#if uncategorised.length > 0}
    <h3 class="category">
      <span>No category</span>{#if hasJobs}<span class="count"
          >{sum(uncategorised)}</span
        >{/if}
    </h3>
    <ul class="chips">
      {#each uncategorised as l (l.label)}
        <li>
          {l.label}
          {#if hasJobs}<span class="count">{countOf(counts, l.label)}</span
            >{/if}
        </li>
      {/each}
    </ul>
  {/if}

  <p class="muted">
    {#if hasJobs}Counts show each job under its current status.{/if}
    Row colours are set per category in the Categories tab of your tracker.
  </p>

  {#if snapshot.unknownLabels.length > 0}
    <h3>Labels found in your data</h3>
    <p class="muted">
      These are not in your label list yet. They have no category and no row
      colour.
    </p>
    <ul class="chips">
      {#each snapshot.unknownLabels as label (label)}
        <li>
          {label}
          {#if hasJobs}<span class="count">{countOf(counts, label)}</span>{/if}
          {#if writable}<button
              disabled={busy}
              aria-label={`Add ${label}`}
              onclick={() => addUnknown(label)}>Add</button
            >{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if writable}
    <h3>Add a label</h3>
    <form class="field-row" onsubmit={add}>
      <label
        >Label name
        <input
          bind:value={name}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "label-error" : undefined}
        /></label
      >
      <label>
        Category
        <!-- onchange, not bind:value: Svelte's select binding finds the choice with
           `option:checked`, which happy-dom (the unit-test DOM) does not match, so the
           binding never updates there. -->
        <select onchange={(e) => (chosen = e.currentTarget.value)}>
          {#each categories as c (c.name)}
            <option value={c.name} selected={c.name === category}
              >{c.name}</option
            >
          {/each}
          <option value="" selected={category === ""}>No category</option>
        </select>
      </label>
      <button class="primary" type="submit" disabled={busy}>Add label</button>
    </form>
    <p role="alert" id="label-error">{error}</p>
  {/if}
  <p role="status">{message}</p>
</section>

<style>
  h3.category {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .swatch {
    flex-shrink: 0;
    width: 16px;
    height: 16px;
    border: 1px solid var(--sh-field-line);
    border-radius: 4px;
  }

  /* Job count next to a status or category name. */
  .count {
    color: var(--sh-muted);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }

  /* Labels shown as chips, grouped by category. */
  ul.chips {
    list-style: none;
    padding: 0;
    margin: 0 0 4px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  ul.chips + p {
    margin-top: 16px;
  }

  ul.chips li {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 0.875rem;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--sh-chip);
  }

  ul.chips li button {
    min-height: 0;
    padding: 3px 8px;
    font-size: 0.8rem;
    border-radius: 999px;
  }

  /* Add-a-label form: fields side by side, wrapping on narrow windows. */
  .field-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 12px;
  }

  .field-row label {
    display: grid;
    gap: 4px;
    font-size: 0.8rem;
    color: var(--sh-muted);
  }

  /* The name field takes the free width (a full line when the window is narrow). */
  .field-row label:first-child {
    flex: 1 1 14rem;
  }

  .field-row label:first-child input {
    width: 100%;
    box-sizing: border-box;
  }

  .field-row label:nth-child(2) {
    flex: 0 1 12rem;
  }

  .field-row label:nth-child(2) select {
    width: 100%;
  }
</style>
