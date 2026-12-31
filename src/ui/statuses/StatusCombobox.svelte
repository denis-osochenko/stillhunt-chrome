<!-- any-status HLD §3.5: a text box with a list of statuses (ARIA combobox). The focus stays in the box; the highlighted row is announced. -->
<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { fold } from "@/tracker/keys";
  import { LABEL_MAX } from "@/tracker/labels";
  import { toneStyle } from "@/ui/kit/tone-style";
  import { createCombobox, type CloseReason } from "./combobox.svelte";
  import type { StatusQuery, StatusRow } from "./options";

  /**
   * `floating`: the list is a popover placed under the box, and the box takes the focus when it
   * appears. Otherwise the list is part of the page and the host focuses `#id` when it wants to.
   */
  let {
    id,
    query,
    label,
    describedby,
    floating,
    onpick,
    onclose,
  }: {
    id: string;
    query: Omit<StatusQuery, "text">;
    /** The box's name where the host has no `<label>` for it. */
    label?: string;
    describedby?: string | undefined;
    floating: boolean;
    onpick: (label: string, category?: string) => void;
    onclose: (why: CloseReason) => void;
  } = $props();

  const combo = createCombobox({
    query: () => query,
    onpick: (...picked) => onpick(...picked),
    onclose: (why) => onclose(why),
  });
  onDestroy(() => combo.destroy());

  const optionId = (index: number) => `${id}-opt-${index}`;

  /** Rows in a row under one heading; `name` null: listed without a group. */
  const groups = $derived.by(() => {
    const found: {
      add: boolean;
      name: string | null;
      items: { row: StatusRow; index: number }[];
    }[] = [];
    for (const [index, row] of combo.list.rows.entries()) {
      const add = row.kind === "add";
      const name = row.kind === "add" ? combo.list.heading : row.group || null;
      const last = found.at(-1);
      if (last && last.add === add && last.name === name)
        last.items.push({ row, index });
      else found.push({ add, name, items: [{ row, index }] });
    }
    return found;
  });

  const announced = $derived.by(() => {
    const { refusal, rows } = combo.list;
    if (refusal !== null) return refusal;
    if (fold(combo.text) === "") return "";
    const count = rows.filter((r) => r.kind === "status").length;
    return count === 1 ? "1 status matches" : `${count} statuses match`;
  });

  $effect(() => {
    const index = combo.active;
    void combo.list;
    if (combo.pointed) return;
    void tick().then(() =>
      document
        .getElementById(optionId(index))
        ?.scrollIntoView?.({ block: "nearest" }),
    );
  });

  // Listeners are added to the elements themselves: a delegated handler runs only after the
  // listeners of the elements around, which must not see the keys the picker takes.
  function boxEvents(box: HTMLInputElement): () => void {
    const keydown = (e: KeyboardEvent) => combo.keydown(e);
    const focus = () => combo.focused();
    // The box keeps the focus when the window loses it: then nothing is closed.
    const blur = () => {
      if (document.activeElement !== box) combo.away();
    };
    box.addEventListener("keydown", keydown);
    box.addEventListener("focus", focus);
    box.addEventListener("blur", blur);
    if (untrack(() => floating)) box.focus();
    return () => {
      box.removeEventListener("keydown", keydown);
      box.removeEventListener("focus", focus);
      box.removeEventListener("blur", blur);
    };
  }

  function rowAt(e: Event): number | null {
    const row = (e.target as Element).closest<HTMLElement>("[data-index]");
    return row ? Number(row.dataset.index) : null;
  }

  function listEvents(node: HTMLElement): () => void {
    // A press anywhere in the list, its scroll bar included, leaves the focus in the box.
    const keep = (e: Event) => e.preventDefault();
    const move = (e: Event) => {
      const index = rowAt(e);
      if (index !== null) combo.hover(index);
    };
    const click = (e: Event) => {
      const index = rowAt(e);
      if (index !== null) combo.pick(index);
    };
    node.addEventListener("pointerdown", keep);
    node.addEventListener("mousedown", keep);
    node.addEventListener("pointermove", move);
    node.addEventListener("click", click);
    if (untrack(() => floating)) node.showPopover?.();
    return () => {
      if (untrack(() => floating)) node.hidePopover?.();
      node.removeEventListener("pointerdown", keep);
      node.removeEventListener("mousedown", keep);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("click", click);
    };
  }
</script>

<div class={["combo", { floating }]}>
  <input
    {id}
    class="box"
    type="text"
    role="combobox"
    aria-expanded="true"
    aria-controls="{id}-list"
    aria-autocomplete="list"
    aria-label={label}
    aria-describedby={describedby}
    aria-activedescendant={combo.active < 0
      ? undefined
      : optionId(combo.active)}
    autocomplete="off"
    spellcheck="false"
    maxlength={LABEL_MAX}
    placeholder="Find or add a status"
    value={combo.text}
    oninput={(e) => combo.type(e.currentTarget.value)}
    {@attach boxEvents}
  />
  <!-- tabindex: Chrome would otherwise make the scrolling list a Tab stop. -->
  <div
    class="list"
    popover={floating ? "manual" : undefined}
    tabindex="-1"
    {@attach listEvents}
  >
    <div id="{id}-list" role="listbox" aria-label="Statuses">
      {#each groups as group, g (g)}
        {#if group.add && g > 0}<div class="sep" role="presentation"></div>{/if}
        {#if group.name === null}
          {#each group.items as item (item.index)}
            {@render option(item.row, item.index)}
          {/each}
        {:else}
          <div role="group" aria-labelledby="{id}-group-{g}">
            <div class="head" id="{id}-group-{g}" role="presentation">
              {group.name}
            </div>
            {#each group.items as item (item.index)}
              {@render option(item.row, item.index)}
            {/each}
          </div>
        {/if}
      {/each}
    </div>
    {#if combo.list.refusal !== null}
      <div class="refusal">{combo.list.refusal}</div>
    {/if}
  </div>
  <span class="sr-only" role="status">{announced}</span>
</div>

{#snippet option(row: StatusRow, index: number)}
  <div
    id={optionId(index)}
    class={[
      "row sh-tone-set",
      {
        active: index === combo.active,
        current: row.kind !== "add" && row.current,
      },
    ]}
    role="option"
    aria-selected={index === combo.active}
    aria-current={row.kind !== "add" && row.current ? "true" : undefined}
    aria-label={row.kind === "add"
      ? `Add ${row.label}${row.category && ` under ${row.category}`}`
      : undefined}
    style={toneStyle(row.tone)}
    data-index={index}
  >
    {#if row.kind === "add"}
      {#if row.category === ""}
        <span class="txt">Add “{row.label}”</span>
      {:else}
        <span class="sh-pill" style={toneStyle(row.tone)}>
          <span class="txt">{row.label}</span>
        </span>
        <span class="tail">{row.category}</span>
      {/if}
    {:else}
      {#if row.kind === "status"}
        <span class="sh-dot" style={toneStyle(row.tone)} aria-hidden="true"
        ></span>
      {/if}
      <!-- prettier-ignore -->
      <span class="txt">{#if row.hit}{row.label.slice(0, row.hit[0])}<mark>{row.label.slice(...row.hit)}</mark>{row.label.slice(row.hit[1])}{:else}{row.label}{/if}</span>
      {#if row.current}<span class="tail" aria-hidden="true">✓</span>{/if}
    {/if}
  </div>
{/snippet}

<style>
  .combo {
    display: block;
    /* The list is placed against this picker's own box. */
    anchor-scope: --sh-status-box;
  }
  .box {
    anchor-name: --sh-status-box;
    box-sizing: border-box;
    width: 100%;
    height: var(--sh-control);
    border: 2px solid var(--sh-focus);
    font-weight: var(--sh-weight-semibold);
  }
  .box::placeholder {
    /* The popup's field is 132px wide inside: the whole text has to fit. */
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-regular);
  }
  .box:focus-visible {
    box-shadow: var(--sh-focus-ring);
  }
  .list {
    box-sizing: border-box;
    padding: var(--sh-space-1) 0;
    overflow-y: auto;
    color: var(--sh-text);
    line-height: var(--sh-leading);
    text-align: left;
  }
  .combo:not(.floating) .list {
    max-height: 360px;
    margin: var(--sh-space-1) 0 0;
  }
  /* Below the box, or above it when that side has more room; it fills the side and scrolls. */
  .list[popover] {
    position: fixed;
    position-anchor: --sh-status-box;
    position-area: block-end span-inline-end;
    position-try-fallbacks:
      flip-block,
      flip-inline,
      flip-block flip-inline;
    position-try-order: most-block-size;
    inset: auto;
    width: max(anchor-size(width), 260px);
    height: fit-content;
    max-height: stretch;
    margin: var(--sh-space-1) 0;
    background: var(--sh-surface);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    box-shadow: var(--sh-shadow-pop);
  }
  .head {
    padding: var(--sh-space-2) var(--sh-space-3) var(--sh-space-1);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-muted);
    overflow-wrap: anywhere;
  }
  .sep {
    height: 1px;
    margin: var(--sh-space-2) 0 0;
    background: var(--sh-line);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    min-height: 34px; /* style-ok: a comfortable row for a pointer */
    margin: 0 var(--sh-space-1);
    padding: 0 var(--sh-space-2);
    border-radius: var(--sh-radius-sm);
    scroll-margin-top: 34px; /* the group's heading stays in sight */
    cursor: pointer;
  }
  .row.active {
    background: var(--sh-hover);
    box-shadow: inset 0 0 0 1.5px var(--sh-field-line);
  }
  .row.current {
    background: var(--sel-bg);
    color: var(--sel-ink);
    font-weight: var(--sh-weight-semibold);
  }
  .txt {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sh-pill {
    min-width: 0;
  }
  .tail {
    margin-left: auto;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-regular);
    color: var(--sh-muted);
    white-space: nowrap;
  }
  .row.current .tail {
    color: inherit;
  }
  mark {
    background: transparent;
    color: inherit;
    font-weight: var(--sh-weight-bold);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .refusal {
    padding: var(--sh-space-2) var(--sh-space-3);
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-alert);
  }
</style>
