<!-- The status mode of a new tracker, for both storages. -->
<script lang="ts">
  import type { StatusMode } from "@/tracker/types";
  import { STATUS_EXAMPLES } from "../status-examples";

  let {
    value,
    onchange,
  }: { value: StatusMode; onchange: (mode: StatusMode) => void } = $props();

  const OPTIONS = [
    ["history", "Status history (several labels)"],
    ["single", "One status per job"],
  ] as const;
</script>

<fieldset>
  <legend>Status mode</legend>
  {#each OPTIONS as [mode, label] (mode)}
    <label>
      <input
        type="radio"
        name="status-mode"
        value={mode}
        checked={value === mode}
        onchange={() => onchange(mode)}
      />
      <span class="option">
        <span>{label}</span><span class="muted">
          {STATUS_EXAMPLES[mode]}
        </span>
      </span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }
</style>
