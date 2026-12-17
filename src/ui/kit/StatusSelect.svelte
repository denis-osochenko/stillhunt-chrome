<!-- A native select with the tone dot of the chosen option; the sh-dot class and the tone carry the colour; a chosen option without a tone shows the neutral dot. -->
<script lang="ts">
  import type { Tone } from "../../tracker/tone";
  import { toneStyle } from "./tone-style";

  type Option = { value: string; label: string; tone: Tone | null };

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

  const chosen = $derived(options.find((o) => o.value === value));
  // The empty choice (None, No category) has no dot; any other shows one, neutral without a tone.
  const dotted = $derived(value !== "" && chosen !== undefined);
</script>

{#if label !== undefined}<label for={id}>{label}</label>{/if}
<span class="sel">
  {#if dotted}
    <span
      class="sh-dot"
      style={toneStyle(chosen?.tone ?? null)}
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
    class:dotted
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
