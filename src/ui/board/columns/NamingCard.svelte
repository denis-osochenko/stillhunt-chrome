<!-- any-status HLD §3.6, PRD §4.3: the dropped card, with a text box for the new status in place of its pill. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { toneStyle } from "@/ui/kit/tone-style";
  import { checkName } from "@/ui/statuses/options";
  import { LABEL_MAX } from "@/tracker/labels";
  import { toneFromColour } from "@/tracker/tone";
  import type { BoardController } from "../state/controller.svelte";
  import { focusCard } from "../shared/card-el";
  import { claimEscape } from "../shared/escape";
  import type { Card, Column } from "../model";

  let {
    card,
    column,
    ctl,
  }: { card: Card; column: Column; ctl: BoardController } = $props();

  const id = $props.id();
  let box: HTMLInputElement | undefined;

  const check = $derived(
    ctl.schema === null ? null : checkName(ctl.schema, ctl.naming?.text ?? ""),
  );
  const line = $derived.by(() => {
    if (check?.kind === "refused") return check.text;
    if (check?.kind !== "exists") return "Enter to save, Esc to cancel";
    const under = check.category === "" ? "" : `, under ${check.category}`;
    return `You already have this one${under}. Enter uses it.`;
  });

  onMount(() => box?.focus());

  // A press elsewhere leaves the box, but the naming ends only with its click, or after the drag it
  // starts: a board redrawn in between would put another card under the pointer.
  let left = false;
  let pressed = false;

  function end() {
    if (left && !pressed && ctl.naming?.key === card.key)
      ctl.confirmNaming(false);
  }

  onMount(() => {
    let later: ReturnType<typeof setTimeout> | undefined;
    const press = () => {
      clearTimeout(later);
      pressed = true;
    };
    // Heard before the clicked control acts, which may leave the board.
    const finish = () => {
      clearTimeout(later);
      pressed = false;
      end();
    };
    // Not every press ends in a click. In a macrotask of its own, as a click or a drop comes first.
    const release = () => {
      clearTimeout(later);
      later = setTimeout(finish);
    };
    // A right press opens the system's menu, and on a Mac its end is never told.
    const move = (e: MouseEvent) => {
      if (pressed && e.buttons === 0) release();
    };
    const listeners = [
      ["mousedown", press],
      ["click", finish],
      ["mouseup", release],
      ["drop", release],
      ["dragend", release],
      ["mousemove", move],
    ] as [string, (e: Event) => void][];
    for (const [type, listener] of listeners)
      window.addEventListener(type, listener, true);
    return () => {
      clearTimeout(later);
      for (const [type, listener] of listeners)
        window.removeEventListener(type, listener, true);
    };
  });

  /** A press on the card around the box is not a click elsewhere: the focus stays. */
  function holdFocus(el: HTMLElement) {
    const press = (e: MouseEvent) => {
      if (e.target !== box) e.preventDefault();
    };
    el.addEventListener("mousedown", press);
    return () => el.removeEventListener("mousedown", press);
  }

  function onkeydown(e: KeyboardEvent) {
    // A key of an input method belongs to the word being composed: not cancelled, and nothing around the box acts on it.
    if (e.isComposing) return e.stopPropagation();
    const key = card.key;
    if (e.key === "Escape") {
      claimEscape(e);
      e.stopPropagation();
      ctl.cancelNaming();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!ctl.confirmNaming(true)) return;
    } else return;
    void focusCard(ctl, key, ".body");
  }

  function onblur() {
    // Also fired when another window takes the focus, and while the box is being removed: with the
    // whole board, as on the browser's Back, nothing is saved. Only afterwards can that be told.
    queueMicrotask(() => {
      if (!box?.isConnected || document.activeElement === box) return;
      left = true;
      end();
    });
  }
</script>

<article class="card" data-key={card.key} {@attach holdFocus}>
  <span class="co">{card.company}</span>
  {#if card.title !== ""}
    <span class="ti">{card.title}</span>
  {:else}
    <span class="ti none">Whole company</span>
  {/if}
  <div
    class="namer sh-tone-set"
    style={toneStyle(toneFromColour(column.color))}
  >
    <span class="sh-dot" aria-hidden="true"></span>
    <input
      bind:this={box}
      bind:value={() => ctl.naming?.text ?? "", (v) => ctl.nameText(v)}
      type="text"
      maxlength={LABEL_MAX}
      autocomplete="off"
      placeholder="Name the status"
      aria-label="New status under {column.name}"
      aria-describedby={id}
      aria-invalid={check?.kind === "refused" ? true : undefined}
      {onkeydown}
      {onblur}
      onfocus={() => (left = false)}
    />
  </div>
  <p {id} class={["hint", { bad: check?.kind === "refused" }]} role="status">
    {line}
  </p>
</article>

<style>
  .card {
    flex: none;
    display: flex;
    flex-direction: column;
    padding: var(--sh-space-3);
    background: var(--sh-surface);
    border: 1px solid var(--sh-field-line);
    border-radius: var(--sh-radius);
    line-height: var(--sh-leading-tight);
  }
  .co {
    font-weight: var(--sh-weight-semibold);
    font-size: var(--sh-text-md);
  }
  .ti {
    font-size: var(--sh-text-sm);
  }
  .ti.none {
    color: var(--sh-muted);
    font-style: italic;
  }
  .namer {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    min-height: 32px;
    margin-top: var(--sh-space-2);
    padding: 0 var(--sh-space-3);
    border: 2px solid var(--sel-dot);
    border-radius: var(--sh-radius-pill);
    background: var(--sel-bg);
    color: var(--sel-ink);
  }
  /* The pill is the field: it shows the focus, not the input inside it. */
  .namer:focus-within {
    border-color: var(--sh-focus);
    box-shadow: var(--sh-focus-ring);
  }
  .namer input {
    flex: 1;
    min-width: 0;
    min-height: 28px;
    padding: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
    color: inherit;
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
  }
  .namer input::placeholder {
    color: var(--sel-ink);
    font-weight: var(--sh-weight-regular);
  }
  .hint {
    margin: var(--sh-space-2) 0 0;
    line-height: var(--sh-leading-tight);
  }
  .hint.bad {
    color: var(--sh-alert);
    font-weight: var(--sh-weight-semibold);
  }
</style>
