<script lang="ts">
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { resolveDefaultStatus } from "@/tracker/settings";
  import { labelCategory, labelColour, toneFromColour } from "@/tracker/tone";
  import { canWrite } from "@/ui/shared/can-write";
  import { isExcel } from "@/ui/shared/file-problem";
  import Section from "@/ui/kit/Section.svelte";
  import StatusSelect from "@/ui/kit/StatusSelect.svelte";
  import { getServices } from "@/ui/shared/services";
  import { createSettingPicker } from "./setting-picker.svelte";

  // add-page HLD §8: Default status.
  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();
  // PRD §8.2: "sheet" becomes "file" wherever the text speaks about the tracker.
  const excel = $derived(isExcel(snapshot));

  const writable = $derived(canWrite(snapshot));
  const labels = $derived(snapshot.schema?.labels ?? []);
  const categories = $derived(snapshot.schema?.categories ?? []);
  const status = $derived(resolveDefaultStatus(snapshot.schema));
  const group = (label: string) =>
    labelCategory(labels, categories, label)?.name;
  const statusOptions = $derived([
    { value: "", label: "None", tone: null },
    ...labels.map((l) => ({
      value: l.label,
      label: l.label,
      tone: toneFromColour(labelColour(labels, categories, l.label)),
      // Listed under its category in the open list; one with no or an unknown category goes under In progress, like the add form and the card menu.
      ...(group(l.label) !== undefined && { group: group(l.label) }),
    })),
  ]);

  const picker = createSettingPicker({
    rpc,
    snapshot: () => snapshot,
    keys: ["defaultStatus"],
  });
  const busy = $derived(picker.busy);
  const statusValue = $derived(
    picker.picked.defaultStatus ?? status.label ?? "",
  );
</script>

<Section
  title="Adding jobs"
  description={excel
    ? "Saved in the Settings tab of your file, so every browser uses them."
    : "Saved in the Settings tab of your sheet, so every browser uses them."}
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
          onchange={(v) => void picker.save("defaultStatus", v)}
        />
        <span id="default-status-hint" class="muted">
          Status of a job you add from the popup.
        </span>
      </div>
    </div>
  {:else}
    <p>Default status: {status.label ?? "None"}</p>
  {/if}
  {#if status.invalid !== undefined}
    <p class="muted">
      "{status.invalid}" in the Settings tab is not a status label.
    </p>
  {/if}
  <p role="status">{picker.message}</p>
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
  .field .muted {
    font-size: var(--sh-text-xs);
  }
  p {
    margin: 0;
  }
</style>
