<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import { fold } from "../../tracker/keys";
  import { findLabel, validateLabel } from "../../tracker/labels";
  import type { LabelDef } from "../../tracker/types";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import Section from "../kit/Section.svelte";
  import StatusPill from "../kit/StatusPill.svelte";
  import { getServices } from "../services";
  import { categoryTone } from "./category-tone";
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
      tone: categoryTone(c.name),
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

  const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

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

<Section
  title="Statuses"
  description="Labels you give each job, grouped by category. A category sets the row colour in your sheet and the badge colour on LinkedIn."
>
  {#each groups as g (g.name)}
    <div class="group">
      <div class="head">
        <span
          class="swatch {g.tone}"
          class:own={g.color}
          aria-hidden="true"
          style:background-color={g.color}
        ></span>
        <h3>{g.name}</h3>
        {#if hasJobs}<span class="count">{jobs(sum(g.labels))}</span>{/if}
      </div>
      <ul class="chips">
        {#each g.labels as l (l.label)}
          <li>
            <StatusPill
              label={l.label}
              tone={g.tone}
              count={hasJobs ? countOf(counts, l.label) : undefined}
            />
          </li>
        {/each}
      </ul>
    </div>
  {/each}

  {#if uncategorised.length > 0}
    <div class="group">
      <div class="head">
        <span class="swatch quiet" aria-hidden="true"></span>
        <h3>No category</h3>
        {#if hasJobs}<span class="count">{jobs(sum(uncategorised))}</span>{/if}
      </div>
      <ul class="chips">
        {#each uncategorised as l (l.label)}
          <li>
            <StatusPill
              label={l.label}
              tone="quiet"
              count={hasJobs ? countOf(counts, l.label) : undefined}
            />
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <p class="muted note">
    {#if hasJobs}Counts show each job under its current status.{/if}
    Row colours are set per category in the Categories tab of your tracker.
  </p>

  {#if snapshot.unknownLabels.length > 0}
    <div class="group">
      <h3>Labels found in your data</h3>
      <p class="muted">
        These are not in your label list yet. They have no category and no row
        colour.
      </p>
      <ul class="chips">
        {#each snapshot.unknownLabels as label (label)}
          <li>
            <StatusPill
              {label}
              tone="quiet"
              count={hasJobs ? countOf(counts, label) : undefined}
            />
            {#if writable}<button
                disabled={busy}
                aria-label={`Add ${label}`}
                onclick={() => addUnknown(label)}>Add</button
              >{/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if writable}
    <form class="add" onsubmit={add}>
      <div class="field">
        <label for="label-name">New label</label>
        <input
          id="label-name"
          placeholder="e.g. Take-home task"
          bind:value={name}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "label-error" : undefined}
        />
      </div>
      <div class="field">
        <label for="label-category">Category</label>
        <!-- onchange, not bind:value: Svelte's select binding finds the choice with
           `option:checked`, which happy-dom (the unit-test DOM) does not match, so the
           binding never updates there. -->
        <select
          id="label-category"
          onchange={(e) => (chosen = e.currentTarget.value)}
        >
          {#each categories as c (c.name)}
            <option value={c.name} selected={c.name === category}
              >{c.name}</option
            >
          {/each}
          <option value="" selected={category === ""}>No category</option>
        </select>
      </div>
      <button type="submit" disabled={busy}>Add label</button>
    </form>
    <p role="alert" id="label-error">{error}</p>
  {/if}
  <p role="status">{message}</p>
</Section>

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    padding: var(--sh-space-3) 0;
    border-bottom: 1px solid var(--sh-line);
  }

  .group p {
    margin: 0;
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }

  h3 {
    flex: 1;
    margin: 0;
    font-size: var(--sh-text-md);
    color: var(--sh-text);
  }

  .swatch {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: var(--sh-radius-sm);
    background: var(--sh-tone-quiet-dot);
  }
  .swatch.progress {
    background: var(--sh-tone-progress-dot);
  }
  .swatch.offer {
    background: var(--sh-tone-offer-dot);
  }
  .swatch.closed {
    background: var(--sh-tone-closed-dot);
  }
  /* A colour the sheet gives the category (set inline) wins over the tone. */
  .swatch.own {
    border: 1px solid var(--sh-field-line);
  }

  /* Job count right of a category name. */
  .count {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
    font-variant-numeric: tabular-nums;
  }

  ul.chips {
    list-style: none;
    padding: 0 0 0 var(--sh-space-5);
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
  }

  ul.chips li {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
  }

  ul.chips li button {
    min-height: 28px;
    padding: 0 var(--sh-space-3);
    font-size: var(--sh-text-xs);
    border-radius: var(--sh-radius-pill);
  }

  .note {
    margin: var(--sh-space-3) 0 0;
  }

  /* Add-label row: name field takes the free width. */
  .add {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 200px auto;
    gap: var(--sh-space-3);
    align-items: end;
    padding-top: var(--sh-space-4);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }

  .field label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }

  @media (max-width: 719px) {
    .add {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
