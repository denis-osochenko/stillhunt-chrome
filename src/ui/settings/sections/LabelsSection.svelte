<script lang="ts">
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { fold } from "@/tracker/keys";
  import { findLabel, validateLabel } from "@/tracker/labels";
  import { toneFromColour } from "@/tracker/tone";
  import type { LabelDef } from "@/tracker/types";
  import { canWrite } from "@/ui/shared/can-write";
  import { describeError } from "@/ui/shared/error-text";
  import { isExcel } from "@/ui/shared/file-problem";
  import Section from "@/ui/kit/Section.svelte";
  import StatusPill from "@/ui/kit/StatusPill.svelte";
  import StatusSelect from "@/ui/kit/StatusSelect.svelte";
  import { toneStyle } from "@/ui/kit/tone-style";
  import { getServices } from "@/ui/shared/services";
  import { describeOutcome } from "./outcome";

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();

  // PRD §8.2: "sheet" becomes "file" wherever the text speaks about the tracker.
  const excel = $derived(isExcel(snapshot));

  // add-page HLD §8: no Add controls on a view-only tracker.
  const writable = $derived(canWrite(snapshot));
  const categories = $derived(snapshot.schema?.categories ?? []);
  const labels = $derived(snapshot.schema?.labels ?? []);
  const groups = $derived(
    categories.map((c) => ({
      name: c.name,
      tone: toneFromColour(c.color),
      labels: labels.filter((l) => fold(l.category) === fold(c.name)),
    })),
  );
  const uncategorised = $derived(
    labels.filter(
      (l) => !categories.some((c) => fold(c.name) === fold(l.category)),
    ),
  );

  let name = $state("");
  let chosen = $state<string | null>(null);
  // A pick that was renamed or removed in the sheet falls back to the first category.
  const category = $derived(
    chosen !== null && categories.some((c) => c.name === chosen)
      ? chosen
      : (categories[0]?.name ?? ""),
  );
  const categoryOptions = $derived(
    categories.map((c) => ({
      value: c.name,
      label: c.name,
      tone: toneFromColour(c.color),
    })),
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
    if (error || busy || categories.length === 0) return;
    const def: LabelDef = { label: name.trim(), category };
    if (await send(def)) {
      name = "";
    }
  }

  function addUnknown(label: string) {
    const target = (
      categories.find((c) => fold(c.name) === fold("In progress")) ??
      categories[0]
    )?.name;
    if (target === undefined) return;
    void send({ label, category: target });
  }
</script>

<Section
  title="Statuses"
  description={excel
    ? "Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your file and tints its rows and status pills."
    : "Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your sheet and tints its rows and status pills."}
>
  {#each groups as g (g.name)}
    <div class="group">
      <div class="head">
        <span class="swatch sh-dot" aria-hidden="true" style={toneStyle(g.tone)}
        ></span>
        <h3>{g.name}</h3>
      </div>
      <ul class="chips">
        {#each g.labels as l (l.label)}
          <li>
            <StatusPill label={l.label} tone={g.tone} />
          </li>
        {/each}
      </ul>
    </div>
  {/each}

  {#if uncategorised.length > 0}
    <div class="group">
      <div class="head">
        <span class="swatch sh-dot" aria-hidden="true"></span>
        <h3>No category</h3>
      </div>
      <ul class="chips">
        {#each uncategorised as l (l.label)}
          <li>
            <StatusPill label={l.label} tone={null} />
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <p class="muted note">
    Row colours are set per category in the Categories tab of your tracker.
  </p>

  {#if snapshot.unknownLabels.length > 0}
    <div class="group">
      <h3>Labels found in your data</h3>
      <p class="muted">
        These are not in your label list yet. Add puts a label under In
        progress.
      </p>
      <ul class="chips">
        {#each snapshot.unknownLabels as label (label)}
          <li>
            <StatusPill {label} tone={null} />
            {#if writable && categories.length > 0}<button
                disabled={busy}
                aria-label={`Add ${label}`}
                onclick={() => addUnknown(label)}
              >
                Add
              </button>{/if}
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
        <StatusSelect
          id="label-category"
          label="Category"
          value={category}
          options={categoryOptions}
          onchange={(v) => (chosen = v)}
        />
      </div>
      <button type="submit" disabled={busy || categories.length === 0}>
        Add label
      </button>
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
    width: 12px;
    height: 12px;
    border-radius: var(--sh-radius-sm);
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
