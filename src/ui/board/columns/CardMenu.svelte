<!-- board HLD §7, PRD §7.2: the ⋮ menu of a card: most used labels, All statuses fly-out, Open items. Fixed layer: the card and the column list clip anything inside them. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { fold } from "@/tracker/keys";
  import { canWrite } from "@/ui/shared/can-write";
  import { rowUrl } from "@/ui/shared/sheet-url";
  import { claimEscape } from "../shared/escape";
  import { isHttp } from "../shared/http-link";
  import StatusPill from "@/ui/kit/StatusPill.svelte";
  import type { BoardController } from "../state/controller.svelte";
  import {
    allStatuses,
    boardOrder,
    labelTone,
    mostUsed,
    type Card,
  } from "../model";

  interface Props {
    card: Card;
    ctl: BoardController;
    /** `focus` false: the user moved elsewhere (outside click, scroll), so focus stays put. */
    onclose(focus?: boolean): void;
  }
  let { card, ctl, onclose }: Props = $props();

  const GAP = 8;
  let root: HTMLElement | undefined;
  let subEl: HTMLElement | undefined = $state();
  let sub = $state(false);
  let pos = $state({ left: 0, top: 0 });
  let subPos = $state({ left: 0, top: 0 });

  const snap = $derived(ctl.snapshot);
  const schema = $derived(snap?.schema ?? null);
  const editable = $derived(canWrite(snap));
  const used = $derived(
    editable && schema !== null && snap !== null
      ? mostUsed(snap.rows, schema.labels, card.label)
      : [],
  );
  const groups = $derived(
    editable && schema !== null
      ? allStatuses(
          schema,
          boardOrder(schema).map((c) => c.name),
        )
      : [],
  );
  const link = $derived(isHttp(card.link) ? card.link : null);
  const sheet = $derived(snap ? rowUrl(snap, card.ref.rowNumber) : null);

  const tone = (label: string) =>
    schema === null ? null : labelTone(schema, label);

  const anchor = () =>
    root?.closest("article")?.querySelector<HTMLElement>(".more") ?? null;

  /** Mockup screen 2: left edge at the ⋮ button, 8 px below it; kept inside the viewport (flips above when short of room). */
  function place() {
    const a = anchor()?.getBoundingClientRect();
    const m = root?.getBoundingClientRect();
    if (!a || !m) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(GAP, Math.min(a.left, vw - m.width - GAP));
    let top = a.bottom + GAP;
    if (top + m.height > vh - GAP) {
      const above = a.top - GAP - m.height;
      top = above >= GAP ? above : Math.max(GAP, vh - m.height - GAP);
    }
    pos = { left, top };
  }

  /** The fly-out sits beside the menu, on its left when the right has no room. */
  function placeSub() {
    const m = root?.getBoundingClientRect();
    const f = subEl?.getBoundingClientRect();
    if (!m || !f) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const right = m.right + 4;
    const left = right + f.width <= vw - GAP ? right : m.left - 4 - f.width;
    const top = Math.max(GAP, Math.min(m.top, vh - f.height - GAP));
    subPos = { left: Math.max(GAP, left), top };
  }

  function moveTo(label: string) {
    onclose();
    void ctl.move(card.key, label);
  }

  function items(): HTMLElement[] {
    const scope = sub ? subEl : root;
    return [
      ...(scope?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
    ].filter((el) => sub || !el.closest(".sub"));
  }

  function focusAt(i: number) {
    const list = items();
    list[(i + list.length) % list.length]?.focus();
  }

  function openSub(focus: boolean) {
    sub = true;
    queueMicrotask(() => {
      placeSub();
      if (focus) focusAt(0);
    });
  }

  /** The pointer moved to another main-menu item: the fly-out goes (focus stays where it is). */
  function hideSub() {
    sub = false;
  }

  function closeSub() {
    sub = false;
    root?.querySelector<HTMLElement>("[data-sub]")?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const key = e.key;
    if (key === "Escape") {
      claimEscape(e);
      if (sub) closeSub();
      else onclose();
    } else if (key === "ArrowDown") {
      e.preventDefault();
      focusAt(at + 1);
    } else if (key === "ArrowUp") {
      e.preventDefault();
      focusAt(at < 0 ? -1 : at - 1);
    } else if (key === "Home") {
      e.preventDefault();
      focusAt(0);
    } else if (key === "End") {
      e.preventDefault();
      focusAt(-1);
    } else if (key === "ArrowRight" && !sub && at >= 0) {
      if (list[at]?.dataset.sub !== undefined) {
        e.preventDefault();
        openSub(true);
      }
    } else if (key === "ArrowLeft" && sub) {
      e.preventDefault();
      closeSub();
    } else if (key === "Tab") {
      onclose();
    }
  }

  onMount(() => {
    place();
    focusAt(0);
    const away = () => onclose(false);
    const outside = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && !root?.contains(t) && !anchor()?.contains(t)) away();
    };
    // The menu is placed once: scrolling the list or board, or resizing, closes it.
    const scrolled = (e: Event) => {
      if (!(e.target instanceof Node) || !root?.contains(e.target)) away();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", away);
    };
  });
</script>

<div
  bind:this={root}
  class="menu"
  role="menu"
  aria-label="Card menu"
  tabindex="-1"
  style:position="fixed"
  style:left="{pos.left}px"
  style:top="{pos.top}px"
  {onkeydown}
>
  {#if editable && used.length > 0}
    <div class="h" aria-hidden="true">Move to · most used</div>
    {#each used as u (u.label)}
      <button
        class="it"
        role="menuitem"
        onpointerenter={hideSub}
        onclick={() => moveTo(u.label)}
      >
        <StatusPill label={u.label} tone={tone(u.label)} />
        <span class="c">{u.count}</span>
      </button>
    {/each}
  {/if}
  {#if editable}
    <button
      class="it"
      role="menuitem"
      data-sub=""
      aria-haspopup="menu"
      aria-expanded={sub}
      onpointerenter={() => !sub && openSub(false)}
      onclick={() => openSub(true)}
    >
      All statuses <span class="c" aria-hidden="true">▸</span>
    </button>
    <div class="sep" role="separator"></div>
  {/if}
  <button
    class="it"
    role="menuitem"
    onpointerenter={hideSub}
    onclick={() => {
      ctl.selected = card.key;
      onclose();
    }}
  >
    Open details
  </button>
  {#if link !== null}
    <a
      class="it"
      role="menuitem"
      href={link}
      target="_blank"
      rel="noreferrer"
      onpointerenter={hideSub}
      onclick={() => onclose()}
    >
      Open link ↗
    </a>
  {/if}
  {#if sheet !== null}
    <a
      class="it"
      role="menuitem"
      href={sheet}
      target="_blank"
      rel="noreferrer"
      onpointerenter={hideSub}
      onclick={() => onclose()}
    >
      Open row in sheet ↗
    </a>
  {/if}
  {#if sub}
    <div
      bind:this={subEl}
      class="menu sub"
      role="menu"
      aria-label="All statuses"
      style:position="fixed"
      style:left="{subPos.left}px"
      style:top="{subPos.top}px"
    >
      {#each groups as g (g.category)}
        <div role="group" aria-label={g.category}>
          <div class="h" aria-hidden="true">{g.category}</div>
          {#each g.labels as label (label)}
            {@const current = fold(label) === fold(card.label)}
            <button class="it" role="menuitem" onclick={() => moveTo(label)}>
              <StatusPill {label} tone={tone(label)} />
              {#if current}<span class="c">current</span>{/if}
            </button>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu {
    z-index: var(--sh-z-raised);
    min-width: 240px;
    max-height: 440px;
    overflow: auto;
    padding: var(--sh-space-2);
    background: var(--sh-surface);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    box-shadow: var(--sh-shadow-pop);
    font-size: var(--sh-text-sm);
  }
  .h {
    padding: var(--sh-space-2) var(--sh-space-3) var(--sh-space-1);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--sh-muted);
  }
  .it {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    width: 100%;
    min-height: 28px;
    padding: var(--sh-space-1) var(--sh-space-3);
    border: 0;
    border-radius: var(--sh-radius-sm);
    background: transparent;
    color: var(--sh-text);
    font-weight: var(--sh-weight-regular);
    text-align: left;
    text-decoration: none;
  }
  .it:hover,
  .it:focus-visible {
    background: var(--sh-hover);
  }
  .c {
    margin-left: auto;
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .sep {
    height: 1px;
    margin: var(--sh-space-2) 0;
    background: var(--sh-line);
  }
</style>
