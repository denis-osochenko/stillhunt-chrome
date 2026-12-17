<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import {
    resolveDefaultStatus,
    resolveFreshHours,
    type SettingKey,
  } from "../../tracker/settings";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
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
  const status = $derived(resolveDefaultStatus(snapshot.schema));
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

<section>
  <h2>Preferences</h2>
  {#if writable}
    <div class="field-row">
      <label
        >Default status for new jobs
        <select
          disabled={busy}
          value={statusValue}
          onchange={(e) => void save("defaultStatus", e.currentTarget.value)}
        >
          <option value="">None</option>
          {#each labels as l (l.label)}
            <option value={l.label}>{l.label}</option>
          {/each}
        </select>
      </label>
      <label
        >Fresh posts on LinkedIn
        <select
          disabled={busy}
          value={freshValue}
          onchange={(e) => void save("freshHours", e.currentTarget.value)}
        >
          {#each freshOptions as n (n)}
            <option value={String(n)}>{hoursText(n)}</option>
          {/each}
        </select>
      </label>
    </div>
  {:else}
    <p>Default status for new jobs: {status.label ?? "None"}</p>
    <p>Fresh posts on LinkedIn: {hoursText(fresh.hours)}</p>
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
</section>

<style>
  .field-row {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .field-row label {
    display: grid;
    gap: 4px;
    font-size: 0.8rem;
    color: var(--sh-muted);
  }
</style>
