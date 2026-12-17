<!-- A native select with the tone dot of the chosen option; the sh-dot and sh-tone-* classes carry the colour. -->
<script lang="ts">
  import type { StatusTone } from "../popup/status-color";

  type Option = { value: string; label: string; tone: StatusTone | null };

  let {
    id,
    label,
    value,
    options,
    disabled = false,
    describedby,
    onchange,
  }: {
    id: string;
    label?: string;
    value: string;
    options: readonly Option[];
    disabled?: boolean;
    describedby?: string;
    onchange: (value: string) => void;
  } = $props();

  const tone = $derived(options.find((o) => o.value === value)?.tone ?? null);
</script>

{#if label !== undefined}<label for={id}>{label}</label>{/if}
<span class="sel">
  {#if tone}
    <span
      class="sh-dot sh-tone-{tone}"
      data-testid="status-dot"
      aria-hidden="true"
    ></span>
  {/if}
  <!-- onchange, not bind:value: Svelte's select binding finds the choice with
       `option:checked`, which happy-dom (the unit-test DOM) does not match. -->
  <select
    {id}
    {value}
    {disabled}
    aria-describedby={describedby}
    class:dotted={tone !== null}
    onchange={(e) => onchange(e.currentTarget.value)}
  >
    {#each options as o (o.value)}
      <option value={o.value} selected={o.value === value}>{o.label}</option>
    {/each}
  </select>
</span>

<style>
  label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .sel {
    position: relative;
    display: block;
  }
  .sel .sh-dot {
    position: absolute;
    left: var(--sh-space-3);
    top: 50%;
    transform: translateY(-50%);
    pointer-events: none;
  }
  select {
    width: 100%;
  }
  select.dotted {
    padding-left: calc(var(--sh-space-3) + var(--sh-space-4));
  }
</style>
