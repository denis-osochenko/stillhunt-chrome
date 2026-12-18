<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import {
    resolveDefaultStatus,
    resolveFreshHours,
    type SettingKey,
  } from "../../tracker/settings";
  import { labelColour, toneFromColour } from "../../tracker/tone";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import Section from "../kit/Section.svelte";
  import StatusSelect from "../kit/StatusSelect.svelte";
  import { getServices } from "../services";
  import { describeOutcome } from "./outcome";

  // add-page HLD §8: Default status and Fresh posts window.
  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();

  const PRESETS = [6, 12, 24, 48, 72, 168];
  const hoursText = (n: number) => (n === 168 ? "7 days" : `${n} hours`);

  const writable = $derived(canWrite(snapshot));
  const labels = $derived(snapshot.schema?.labels ?? []);
  const categories = $derived(snapshot.schema?.categories ?? []);
  const status = $derived(resolveDefaultStatus(snapshot.schema));
  const statusOptions = $derived([
    { value: "", label: "None", tone: null },
    ...labels.map((l) => ({
      value: l.label,
      label: l.label,
      tone: toneFromColour(labelColour(labels, categories, l.label)),
      // Listed under its category in the open list; a label without one stays ungrouped.
      ...(l.category !== "" && { group: l.category }),
    })),
  ]);
  const fresh = $derived(resolveFreshHours(snapshot.schema));
  const freshOptions = $derived(
    PRESETS.includes(fresh.hours)
      ? PRESETS
      : [...PRESETS, fresh.hours].sort((a, b) => a - b),
  );

  // A pick shows until the write fails; then the stored value is back.
  let picked = $state<Partial<Record<SettingKey, string>>>({});
  const statusValue = $derived(picked.defaultStatus ?? status.label ?? "");
  const freshValue = $derived(picked.freshHours ?? String(fresh.hours));
  // add-page HLD §8: a new snapshot (refresh, push, another tracker) is the truth again.
  $effect.pre(() => {
    void snapshot.loadedAt;
    void snapshot.source?.id;
    void snapshot.schema?.settings?.defaultStatus;
    void snapshot.schema?.settings?.freshHours;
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
</script>

<Section
  title="Adding jobs"
  description="Saved in the Settings tab of your sheet, so every browser uses them."
>
  {#if writable}
    <div class="fields">
      <div class="field">
        <StatusSelect
          id="default-status"
          label="Default status"
          describedby="default-status-hint"
          disabled={busy}
          value={statusValue}
          options={statusOptions}
          onchange={(v) => void save("defaultStatus", v)}
        />
        <span id="default-status-hint" class="muted"
          >Status of a job you add from the popup.</span
        >
      </div>
      <div class="field">
        <label for="fresh-hours">Fresh posts</label>
        <select
          id="fresh-hours"
          aria-describedby="fresh-hours-hint"
          disabled={busy}
          value={freshValue}
          onchange={(e) => void save("freshHours", e.currentTarget.value)}
        >
          {#each freshOptions as n (n)}
            <option value={String(n)}>{hoursText(n)}</option>
          {/each}
        </select>
        <span id="fresh-hours-hint" class="muted"
          >Posts newer than this stand out on LinkedIn.</span
        >
      </div>
    </div>
  {:else}
    <p>Default status: {status.label ?? "None"}</p>
    <p>Fresh posts: {hoursText(fresh.hours)}</p>
  {/if}
  {#if status.invalid !== undefined}
    <p class="muted">
      "{status.invalid}" in the Settings tab is not a status label.
    </p>
  {/if}
  {#if fresh.invalid !== undefined}
    <p class="muted">
      "{fresh.invalid}" in the Settings tab is not a number of hours from 1 to
      168; using 12.
    </p>
  {/if}
  <p role="status">{message}</p>
</Section>

<style>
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
  .field .muted {
    font-size: var(--sh-text-xs);
  }
  p {
    margin: 0;
  }
</style>
