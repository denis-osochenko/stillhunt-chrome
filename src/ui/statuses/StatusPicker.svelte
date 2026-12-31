<!-- any-status HLD §3.5: the status field. Closed, a button in the status's tone; open, StatusCombobox. -->
<script lang="ts">
  import { flushSync, onDestroy } from "svelte";
  import { toneStyle } from "@/ui/kit/tone-style";
  import type { CloseReason } from "./combobox.svelte";
  import { listStatuses, type StatusQuery } from "./options";
  import StatusCombobox from "./StatusCombobox.svelte";

  let {
    id,
    label,
    query,
    describedby,
    onpick,
    onopenchange,
  }: {
    id: string;
    label: string;
    query: Omit<StatusQuery, "text">;
    /** The id of a text that explains the field. */
    describedby?: string | undefined;
    onpick: (label: string, category?: string) => void;
    onopenchange?: (open: boolean) => void;
  } = $props();

  let open = $state(false);
  let button = $state<HTMLButtonElement>();

  const tone = $derived.by(() => {
    const current = listStatuses({ ...query, text: "" }).rows.find(
      (r) => r.kind === "status" && r.current,
    );
    return current?.tone ?? null;
  });
  const set = $derived(query.current !== "");

  function show(): void {
    open = true;
    onopenchange?.(true);
    flushSync(); // the box is focused in the same turn
  }

  function close(why: CloseReason): void {
    open = false;
    onopenchange?.(false);
    if (why === "away") return;
    flushSync();
    button?.focus();
  }

  onDestroy(() => {
    if (open) onopenchange?.(false);
  });

  // Added to the element itself, so that the listeners around never see the keys taken here.
  function buttonKeys(node: HTMLButtonElement): () => void {
    const keydown = (e: KeyboardEvent) => {
      if (!["Enter", " ", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) show();
    };
    node.addEventListener("keydown", keydown);
    return () => node.removeEventListener("keydown", keydown);
  }

  /** A press on the label of the open box would take the focus from it, and close the list. */
  function keepFocus(node: HTMLLabelElement): () => void {
    const press = (e: Event) => {
      if (open) e.preventDefault();
    };
    node.addEventListener("mousedown", press);
    return () => node.removeEventListener("mousedown", press);
  }
</script>

<label id="{id}-label" for={id} {@attach keepFocus}>{label}</label>
{#if open}
  <StatusCombobox
    {id}
    {query}
    {describedby}
    floating
    {onpick}
    onclose={close}
  />
{:else}
  <button
    bind:this={button}
    {id}
    type="button"
    class={["closed sh-tone-set", { tinted: set }]}
    style={set ? toneStyle(tone) : undefined}
    aria-haspopup="listbox"
    aria-expanded="false"
    aria-labelledby="{id}-label {id}-value"
    aria-describedby={describedby}
    onclick={show}
    {@attach buttonKeys}
  >
    {#if set}<span class="sh-dot" aria-hidden="true"></span>{/if}
    <span class="txt" id="{id}-value">{set ? query.current : "No status"}</span>
    <span class="chevron" aria-hidden="true"></span>
  </button>
{/if}

<style>
  label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .closed {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    box-sizing: border-box;
    width: 100%;
    height: var(--sh-control);
    padding: 0 var(--sh-space-3);
    border: 1px solid var(--sh-field-line);
    background: var(--sh-field);
    color: var(--sh-muted);
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-regular);
    text-align: left;
  }
  .closed:focus-visible {
    outline: none;
    border-color: var(--sh-focus);
    box-shadow: var(--sh-focus-ring);
  }
  .tinted,
  .tinted:hover:not(:disabled) {
    background: var(--sel-bg);
    color: var(--sel-ink);
    font-weight: var(--sh-weight-semibold);
    border-color: transparent;
    box-shadow: inset 0 0 0 1.5px var(--sel-dot);
  }
  .tinted:focus-visible {
    border-color: transparent;
    box-shadow:
      inset 0 0 0 2px var(--sel-dot),
      var(--sh-focus-ring);
  }
  .txt {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chevron {
    flex: none;
    width: 6px;
    height: 6px;
    margin: 0 0 0 auto;
    border: solid var(--sh-muted);
    border-width: 0 1.5px 1.5px 0;
    transform: translateY(-2px) rotate(45deg);
  }
</style>
