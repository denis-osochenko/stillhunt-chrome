<!-- board HLD §7 Panel: the card's details, docked, over the board or full width. Edits go through the controller (board HLD §8.3). -->
<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { currentLabel } from "@/tracker/status";
  import { rowUrl } from "@/ui/shared/sheet-url";
  import StatusSelect from "@/ui/kit/StatusSelect.svelte";
  import type { BoardController } from "../state/controller.svelte";
  import PanelField from "./PanelField.svelte";
  import type { CheckResult } from "./field-edit.svelte";
  import { createFocusReturn } from "./focus-return";
  import PanelHistory from "./PanelHistory.svelte";
  import UpdatedOn from "./UpdatedOn.svelte";
  import {
    COMPANY_REQUIRED,
    CONFLICT_NOTE,
    LIMITS,
    NO_LONGER,
    footerText,
  } from "./panel-text";
  import {
    isFormula,
    isTyped,
    makesDuplicate,
    statusOptions,
  } from "./cell-rules";
  import { claimEscape, escapeClaimed } from "../shared/escape";
  import { pressCloses, trapTab } from "./focus-trap";
  import { cardEl } from "../shared/card-el";
  import { MOTION_MS, motionMs } from "../shared/motion";
  import { panelMotion } from "./panel-motion";
  import { createPanelSize } from "./panel-size.svelte";

  let { ctl }: { ctl: BoardController } = $props();

  const size = createPanelSize();
  onDestroy(() => size.destroy());

  let root = $state<HTMLElement>();
  let saving = $state(0);
  let failure = $state<string | null>(null);

  const key = $derived(ctl.selected);
  const row = $derived(ctl.selectedRow);
  const snapshot = $derived(ctl.snapshot);
  const readOnly = $derived(snapshot?.readOnly === true);
  const history = $derived(row !== undefined && row.status.length > 1);
  const current = $derived(
    row === undefined ? "" : (currentLabel(row.status) ?? ""),
  );
  const statusList = $derived(
    snapshot === null ? [] : statusOptions(snapshot, current),
  );
  const footer = $derived(
    footerText(failure, saving > 0, ctl.selectedInfo?.pending ?? null),
  );
  const url = $derived(
    snapshot && row ? rowUrl(snapshot, row.ref.rowNumber) : null,
  );

  const focusBack = createFocusReturn(() => root);
  const cardButton = (k: string) => () =>
    cardEl(k)?.querySelector("button") ?? null;

  // Per open: one session. Its key follows the card through a rename; a card opened later gets its own.
  let session = $state.raw({ key: "", opened: -1 });
  $effect.pre(() => {
    if (key === null) return;
    const opened = ctl.opened;
    untrack(() => {
      if (session.opened !== opened) {
        session = { key, opened };
        saving = 0;
      } else session.key = key;
    });
  });

  // Opening, or switching to another card: scroll it into view and take focus into the panel; a rename or re-sort keeps focus.
  let shown = 0;
  $effect(() => {
    if (key === null) {
      shown = 0;
      failure = null;
      return;
    }
    if (ctl.opened === shown) return;
    shown = ctl.opened;
    failure = null;
    focusBack.remember(cardButton(key));
    cardEl(key)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    void tick().then(() => root?.focus());
  });

  function close() {
    // A field still being edited saves first: its blur commits while the card is still open.
    const active = document.activeElement;
    if (root?.contains(active) && active instanceof HTMLElement) active.blur();
    const k = ctl.selected;
    ctl.selected = null;
    if (k !== null) focusBack.restore(cardButton(k));
  }

  /** A press on the board's own background closes the panel (PRD §7.3). */
  const onwindowpointer = (e: PointerEvent) =>
    key !== null && ctl.drag === null && pressCloses(e.target, root) && close();

  /** Esc closes the panel from anywhere, unless a layer above it claimed the key or a drag is on (board HLD §7). */
  function onwindowkey(e: KeyboardEvent) {
    if (e.key !== "Escape" || key === null || escapeClaimed(e)) return;
    if (ctl.drag !== null) return;
    claimEscape(e);
    close();
  }

  // Closures take their block's session and read `s.key` when called: a late save goes to the card's current key, or nowhere; an explicit `at` wins. The footer follows a save only while its open is on screen.
  async function send(
    k: string,
    go: () => ReturnType<typeof ctl.edit>,
    s: typeof session,
  ) {
    if (!ctl.rows.some((r) => r.ref.key === k)) return { error: NO_LONGER };
    if (s === session) {
      saving++;
      failure = null;
    }
    try {
      const r = await go();
      if ("error" in r && s === session) failure = r.error;
      return r;
    } finally {
      if (s === session) saving--;
    }
  }
  const edit =
    (header: string, s: typeof session) =>
    (text: string, expected: string, at = s.key) =>
      send(at, () => ctl.edit(at, header, text, expected), s);
  const mine = (header: string, s: typeof session) => (text: string) =>
    send(s.key, () => ctl.useMine(s.key, header, text), s);

  const duplicateOf =
    (field: "company" | "title") =>
    (text: string): CheckResult =>
      row !== undefined && makesDuplicate(ctl.rows, row, field, text)
        ? { duplicate: true }
        : null;
  async function setUpdated(date: string) {
    if (row === undefined) return;
    const s = session;
    const r = await edit("Updated on", s)(date, row.updatedOn ?? "");
    if ("conflict" in r && s === session) failure = CONFLICT_NOTE;
  }
  const company = (text: string): CheckResult =>
    text.trim() === ""
      ? { error: COMPANY_REQUIRED }
      : duplicateOf("company")(text);
  /** A drag is on: the overlay or full panel steps aside so the board shows; docked covers nothing and stays (PRD §7.3). */
  const away = $derived(ctl.drag !== null && size.mode !== "docked");
  const widthStyle = $derived(
    size.mode === "full" ? undefined : `width: ${size.width}px`,
  );
</script>

<!-- The filters listen on window too and run before this handler only because they mount before the panel. -->
<svelte:window onkeydown={onwindowkey} onpointerdown={onwindowpointer} />

{#if key !== null}
  <div
    bind:this={root}
    class="panel {size.mode}"
    class:away
    inert={away}
    style={widthStyle}
    role="dialog"
    aria-label="Job details"
    tabindex="-1"
    onkeydown={(e) => root && trapTab(e, root)}
    transition:panelMotion={{ mode: size.mode, duration: motionMs(MOTION_MS) }}
  >
    {#if row === undefined}
      <div class="gone">
        <p>{NO_LONGER}</p>
        <button type="button" onclick={close}>Close</button>
      </div>
    {:else}
      {#each [session] as s (s)}
        <div class="band">
          <div class="top">
            <span class="col">{ctl.selectedInfo?.column ?? ""}</span>
            {#if url !== null}
              <a href={url} target="_blank" rel="noreferrer">
                Open row in sheet ↗
              </a>
            {/if}
            <button
              type="button"
              class="x"
              aria-label="Close"
              title="Close"
              onclick={close}
            >
              ✕
            </button>
          </div>
          <div class="band-co">
            <PanelField
              band
              required
              label="Company"
              value={row.company}
              limit={LIMITS.Company}
              readonly={readOnly}
              formula={isFormula(row, "Company")}
              check={company}
              save={edit("Company", s)}
              useMine={mine("Company", s)}
            />
          </div>
          <PanelField
            band
            label="Title"
            value={row.title}
            limit={LIMITS.Title}
            readonly={readOnly}
            formula={isFormula(row, "Title")}
            check={duplicateOf("title")}
            save={edit("Title", s)}
            useMine={mine("Title", s)}
          />
          <PanelField
            band
            link
            label="Link"
            value={row.link ?? ""}
            limit={LIMITS.Link}
            readonly={readOnly}
            formula={isFormula(row, "Link")}
            save={edit("Link", s)}
            useMine={mine("Link", s)}
          />
        </div>
        <div class="body">
          <div class="pair">
            <div class="status">
              {#if readOnly}
                <span class="lbl">Status</span>
                <div class="plain">{current}</div>
              {:else}
                <StatusSelect
                  id="panel-status"
                  label="Status"
                  tinted
                  value={current}
                  options={statusList}
                  onchange={(v) => {
                    if (v !== "") void ctl.move(row.ref.key, v);
                  }}
                />
              {/if}
            </div>
            <PanelField
              label="Salary"
              value={row.salary ?? ""}
              limit={LIMITS.Salary}
              readonly={readOnly}
              formula={isFormula(row, "Salary")}
              save={edit("Salary", s)}
              useMine={mine("Salary", s)}
            />
          </div>
          <PanelField
            area
            label="Notes"
            value={row.notes ?? ""}
            limit={LIMITS.Notes}
            readonly={readOnly}
            formula={isFormula(row, "Notes")}
            save={edit("Notes", s)}
            useMine={mine("Notes", s)}
          />
          {#each Object.keys(row.extra) as header (header)}
            <PanelField
              label={header}
              note="your column"
              value={row.extra[header] ?? ""}
              limit={LIMITS.extra}
              readonly={readOnly}
              formula={isFormula(row, header)}
              typed={isTyped(row, header)}
              save={edit(header, s)}
              useMine={mine(header, s)}
            />
          {/each}
          {#if history && snapshot}
            <PanelHistory labels={row.status} {snapshot} />
          {/if}
          <UpdatedOn {row} {snapshot} onpick={setUpdated} />
        </div>
        <footer role="status" aria-live="polite">
          {#if footer === "Saved"}✓&nbsp;{/if}{footer}
        </footer>
      {/each}
    {/if}
  </div>
{/if}

<style>
  .panel {
    display: flex;
    flex-direction: column;
    background: var(--sh-surface);
    border-left: 1px solid var(--sh-line);
    z-index: var(--sh-z-panel);
    min-height: 0;
    outline: none;
  }
  .panel.docked {
    flex: none;
  }
  .panel.overlay {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    box-shadow: -12px 0 32px rgb(17 27 25 / 18%); /* style-ok: the panel's own drop shadow */
  }
  .panel.full {
    position: absolute;
    inset: 0;
    border-left: 0;
  }
  .panel.overlay,
  .panel.full {
    transition: 160ms ease; /* style-ok: the step-aside slide */
    transition-property: transform, opacity;
  }
  .panel.away {
    transform: translateX(100%);
    opacity: 0;
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .panel.overlay,
    .panel.full {
      transition: none;
    }
  }
  .band {
    flex: none;
    background: var(--sh-bar);
    color: var(--sh-bar-text);
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-2);
  }
  .band :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
    margin-bottom: var(--sh-space-1);
  }
  .top .col {
    flex: 1;
  }
  .top a {
    color: var(--sh-bar-text);
  }
  .x {
    background: transparent;
    border-color: transparent;
    color: var(--sh-bar-text);
    min-height: 32px; /* style-ok: icon button in the band */
    width: 32px;
    padding: 0;
  }
  .x:hover:not(:disabled) {
    background: var(--sh-hover);
    border-color: var(--sh-heading);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--sh-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sh-space-3);
    flex: none;
  }
  .status {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    min-width: 0;
  }
  .lbl {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .plain {
    min-height: var(--sh-control);
    display: flex;
    align-items: center;
    padding: 0 var(--sh-space-3);
    background: var(--sh-hover);
    border-radius: var(--sh-radius);
  }
  footer {
    flex: none;
    padding: var(--sh-space-2) var(--sh-space-4);
    border-top: 1px solid var(--sh-line);
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .gone {
    padding: var(--sh-space-5) var(--sh-space-4);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
    align-items: flex-start;
  }
</style>
