<!-- add-page HLD §5: a native select drawn by us (Chrome customizable select): tone dot, grouped list; the sh-dot class and the tone carry the colour. -->
<script lang="ts">
  import type { Tone } from "@/tracker/tone";
  import { toneStyle } from "./tone-style";

  /** `group` is the heading the option is listed under in the open list (a sheet category); none: ungrouped. */
  export type Option = {
    value: string;
    label: string;
    tone: Tone | null;
    group?: string;
  };

  let {
    id,
    label,
    value,
    options,
    disabled = false,
    describedby,
    tinted = false,
    onchange,
  }: {
    id: string;
    label?: string;
    value: string;
    options: readonly Option[];
    disabled?: boolean;
    describedby?: string;
    /** Paint the closed field in the chosen option's tone (fill, ink and ring), not only its dot. */
    tinted?: boolean;
    onchange: (value: string) => void;
  } = $props();

  /** `:open` is unknown to happy-dom (the selector throws there): a select it cannot test counts as closed. */
  function isOpen(el: HTMLSelectElement): boolean {
    try {
      return el.matches(":open");
    } catch {
      return false;
    }
  }

  /** Esc closes the picker only: the dialog or panel around it keeps the key for the next press (board HLD §7). No preventDefault, so Chrome still closes the picker. */
  function onkeydown(e: KeyboardEvent & { currentTarget: HTMLSelectElement }) {
    if (e.key === "Escape" && isOpen(e.currentTarget)) e.stopPropagation();
  }

  const chosen = $derived(options.find((o) => o.value === value));
  // The empty choice (None, No category) has no dot; any other shows one, neutral without a tone.
  const dotted = $derived(value !== "" && chosen !== undefined);
  // Ungrouped options first, then one heading per group in order of first appearance.
  const loose = $derived(options.filter((o) => o.group === undefined));
  const groups = $derived(
    [
      ...new Set(
        options.flatMap((o) => (o.group === undefined ? [] : [o.group])),
      ),
    ].map((name) => ({
      name,
      items: options.filter((o) => o.group === name),
    })),
  );
</script>

{#if label !== undefined}<label for={id}>{label}</label>{/if}
<span
  class={["sel sh-tone-set", { tinted }]}
  style={tinted && dotted ? toneStyle(chosen?.tone ?? null) : undefined}
>
  <!-- onchange, not bind:value: Svelte's select binding finds the choice with
       `option:checked`, which happy-dom (the unit-test DOM) does not match. -->
  <select
    {id}
    {value}
    {disabled}
    aria-describedby={describedby}
    class={{ dotted }}
    {onkeydown}
    onchange={(e) => onchange(e.currentTarget.value)}
  >
    <!-- Customizable select: the button and selectedcontent draw the closed field from the chosen option. -->
    <button type="button"><selectedcontent></selectedcontent></button>
    {#each loose as o (o.value)}
      {@render choice(o)}
    {/each}
    {#each groups as g (g.name)}
      <optgroup label={g.name}>
        <legend>{g.name}</legend>
        {#each g.items as o (o.value)}
          {@render choice(o)}
        {/each}
      </optgroup>
    {/each}
  </select>
</span>

{#snippet choice(o: Option)}
  <!-- prettier-ignore -->
  <option class="sh-tone-set" value={o.value} selected={o.value === value} style={toneStyle(o.tone)}>{#if o.value !== ""}<span class="sh-dot" style={toneStyle(o.tone)} data-testid="status-dot" aria-hidden="true"></span>{/if}<span class="txt">{o.label}</span></option>
{/snippet}

<style>
  label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .sel {
    display: block;
  }
  select,
  select::picker(select) {
    appearance: base-select;
  }
  select {
    display: flex;
    align-items: center;
    width: 100%;
    height: var(--sh-control);
    padding: 0;
    background-image: none; /* base.css draws a chevron here; the picker icon replaces it */
    cursor: pointer;
  }
  select > button {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    flex: 1 1 auto;
    height: 100%;
    min-width: 0;
    padding: 0 0 0 var(--sh-space-3);
    cursor: inherit;
  }
  selectedcontent {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    min-width: 0;
  }
  select:not(.dotted) > button {
    color: var(--sh-muted);
  }
  select::picker-icon {
    /* A chevron in the muted colour, drawn with the arrow trick the other selects use. */
    content: "";
    flex: none;
    width: 6px;
    height: 6px;
    margin: 0 var(--sh-space-3) 0 auto;
    border: solid var(--sh-muted);
    border-width: 0 1.5px 1.5px 0;
    transform: translateY(-2px) rotate(45deg);
    transition: transform 120ms ease;
  }
  select:open::picker-icon {
    transform: translateY(1px) rotate(225deg);
  }
  select:focus-visible {
    outline: none;
    border-color: var(--sh-focus);
    box-shadow: var(--sh-focus-ring);
  }
  .tinted select.dotted {
    background: var(--sel-bg);
    color: var(--sel-ink);
    font-weight: var(--sh-weight-semibold);
    border-color: transparent;
    box-shadow: inset 0 0 0 1.5px var(--sel-dot);
  }
  .tinted select.dotted:open {
    box-shadow: inset 0 0 0 2px var(--sel-dot);
  }
  .tinted select.dotted:focus-visible {
    box-shadow:
      inset 0 0 0 2px var(--sel-dot),
      var(--sh-focus-ring);
  }
  .tinted select.dotted > button {
    color: inherit;
  }
  .txt {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The open list: below or above the field, on whichever side has more room (the popup is
     only as tall as its form), never over the field; it fills that side and scrolls past it. */
  select::picker(select) {
    box-sizing: border-box;
    position-area: block-end span-inline-end;
    position-try-fallbacks: flip-block;
    position-try-order: most-block-size;
    margin: var(--sh-space-1) 0;
    padding: var(--sh-space-1) 0;
    min-width: max(anchor-size(width), 220px);
    max-height: stretch;
    overflow-y: auto;
    background: var(--sh-surface);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    box-shadow: var(--sh-shadow-pop);
  }
  optgroup {
    display: block;
  }
  optgroup > legend {
    margin: 0;
    padding: var(--sh-space-2) var(--sh-space-3) var(--sh-space-1);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-muted);
  }
  option {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    min-height: 34px; /* style-ok: a comfortable row for a pointer */
    margin: 0 var(--sh-space-1);
    padding: 0 var(--sh-space-3);
    border-radius: var(--sh-radius-sm);
    color: var(--sh-text);
    font-weight: var(--sh-weight-regular);
    cursor: pointer;
  }
  option:hover,
  option:focus-visible {
    background: var(--sh-hover);
  }
  option:checked {
    background: var(--sel-bg);
    color: var(--sel-ink);
    font-weight: var(--sh-weight-semibold);
  }
  option::checkmark {
    order: 1;
    margin-left: auto;
  }
</style>
