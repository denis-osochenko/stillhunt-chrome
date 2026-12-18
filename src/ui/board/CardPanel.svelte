<!-- board HLD §7 Panel: the card's details, docked, over the board or full width. Edits go through the controller (board HLD §8.3). -->
<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { rowKey } from "../../tracker/keys";
  import { currentLabel } from "../../tracker/status";
  import { rowUrl } from "../sheet-url";
  import StatusSelect from "../kit/StatusSelect.svelte";
  import type { BoardController } from "./controller.svelte";
  import PanelField from "./PanelField.svelte";
  import PanelHistory from "./PanelHistory.svelte";
  import {
    COMPANY_REQUIRED,
    DUPLICATE,
    LIMITS,
    NO_LONGER,
    datesLine,
    footerText,
    isFormula,
    layerAbove,
    pressCloses,
    statusOptions,
  } from "./panel-logic";
  import { MOTION_MS, motionMs, panelMotion } from "./motion";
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
  const found = $derived(
    key === null
      ? null
      : ctl.board.columns
          .flatMap((c) => c.cards.map((card) => ({ card, column: c })))
          .find((x) => x.card.key === key),
  );
  const history = $derived(row !== undefined && row.status.length > 1);
  const current = $derived(
    row === undefined ? "" : (currentLabel(row.status) ?? ""),
  );
  const statusList = $derived(
    snapshot === null ? [] : statusOptions(snapshot, current),
  );
  const footer = $derived(
    footerText(failure, saving > 0, found?.card.pending ?? null),
  );
  const url = $derived(
    snapshot && row ? rowUrl(snapshot, row.ref.rowNumber) : null,
  );

  const cardEl = (k: string): HTMLElement | undefined =>
    [...document.querySelectorAll<HTMLElement>("[data-key]")].find(
      (e) => e.dataset.key === k,
    );

  // Focus returns to what had it when the panel opened (PRD §12); openKey: the card's key as last seen.
  let opener: HTMLElement | null = null;
  let openKey = "";
  $effect.pre(() => {
    if (key !== null) openKey = key;
  });
  const outside = (el: Element | null): el is HTMLElement =>
    el instanceof HTMLElement &&
    el !== document.body &&
    !(root?.contains(el) ?? false);

  // Opening, or switching to another row: scroll the card into view and take focus into the panel.
  let shownRow: number | null = null;
  $effect(() => {
    const at = row?.ref.rowNumber ?? (key === null ? null : -1);
    if (at === shownRow) return;
    shownRow = at;
    failure = null;
    if (at === null) return;
    const active = document.activeElement;
    if (outside(active)) opener = active;
    else if (opener === null && key !== null)
      opener = cardEl(key)?.querySelector("button") ?? null;
    if (key !== null)
      cardEl(key)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    void tick().then(() => root?.focus());
  });

  function close() {
    // A field still being edited saves first: its blur commits while the card is still open.
    const active = document.activeElement;
    if (root?.contains(active ?? null) && active instanceof HTMLElement)
      active.blur();
    const k = ctl.selected;
    const back = opener;
    opener = null;
    ctl.selected = null;
    if (k === null) return;
    void tick().then(() => {
      const target =
        back?.isConnected === true
          ? back
          : cardEl(k)?.querySelector<HTMLElement>("button");
      if (target) target.focus();
      else {
        const main = document.querySelector<HTMLElement>("main");
        if (main) {
          main.tabIndex = -1;
          main.focus();
        }
      }
    });
  }

  /** A press on the board's own background closes the panel (PRD §7.3). */
  const onwindowpointer = (e: PointerEvent) =>
    key !== null && ctl.drag === null && pressCloses(e.target, root) && close();

  /** Esc closes the panel from anywhere, unless a menu or dialog is open above it or a drag is on (board HLD §7). */
  function onwindowkey(e: KeyboardEvent) {
    if (e.key !== "Escape" || key === null || e.defaultPrevented) return;
    // A menu, a dialog or the open date filter is above the panel: Esc is theirs.
    if (ctl.drag !== null || layerAbove()) return;
    e.preventDefault();
    close();
  }

  const FOCUSABLE =
    'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Tab" && root) {
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = items[0];
      const last = items[items.length - 1];
      if (first === undefined || last === undefined) return;
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  async function run(
    go: () => Promise<{ ok: true } | { conflict: string } | { error: string }>,
  ) {
    saving++;
    failure = null;
    try {
      const r = await go();
      if ("error" in r) failure = r.error;
      return r;
    } finally {
      saving--;
    }
  }

  // Each closure names the row open when it was built (a blur): a late follow-up save goes to that row, or nowhere.
  const send = (k: string, go: () => ReturnType<typeof ctl.edit>) =>
    ctl.rows.some((r) => r.ref.key === k)
      ? run(go)
      : Promise.resolve({ error: NO_LONGER });
  const edit =
    (header: string, k = openKey) =>
    (text: string, expected: string, at = k) =>
      send(at, () => ctl.edit(at, header, text, expected));
  const mine =
    (header: string, k = openKey) =>
    (text: string) =>
      send(k, () => ctl.useMine(k, header, text));

  /** Company or Title would make the row a duplicate of another (PRD §7.3). */
  function duplicateOf(field: "company" | "title") {
    return (text: string): string | null => {
      if (row === undefined || snapshot === null) return null;
      const k =
        field === "company"
          ? rowKey(text, row.title)
          : rowKey(row.company, text);
      const clash = ctl.rows.some(
        (r) => r.ref.key === k && r.ref.key !== row.ref.key,
      );
      return clash ? DUPLICATE : null;
    };
  }
  const company = (text: string) =>
    text.trim() === "" ? COMPANY_REQUIRED : duplicateOf("company")(text);
  const widthStyle = $derived(
    size.mode === "full" ? undefined : `width: ${size.width}px`,
  );
</script>

<svelte:window onkeydown={onwindowkey} onpointerdown={onwindowpointer} />

{#if key !== null}
  <div
    bind:this={root}
    class="panel {size.mode}"
    style={widthStyle}
    role="dialog"
    aria-label="Job details"
    tabindex="-1"
    {onkeydown}
    transition:panelMotion={{ mode: size.mode, duration: motionMs(MOTION_MS) }}
  >
    {#if row === undefined}
      <div class="gone">
        <p>{NO_LONGER}</p>
        <button type="button" onclick={close}>Close</button>
      </div>
    {:else}
      {#key row.ref.rowNumber}
        <div class="band">
          <div class="top">
            <span class="col">{found?.column.name ?? ""}</span>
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
              save={edit("Company")}
              useMine={mine("Company")}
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
            save={edit("Title")}
            useMine={mine("Title")}
          />
          <PanelField
            band
            link
            label="Link"
            value={row.link ?? ""}
            limit={LIMITS.Link}
            readonly={readOnly}
            formula={isFormula(row, "Link")}
            save={edit("Link")}
            useMine={mine("Link")}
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
              save={edit("Salary")}
              useMine={mine("Salary")}
            />
          </div>
          <PanelField
            area
            label="Notes"
            value={row.notes ?? ""}
            limit={LIMITS.Notes}
            readonly={readOnly}
            formula={isFormula(row, "Notes")}
            save={edit("Notes")}
            useMine={mine("Notes")}
          />
          {#each Object.keys(row.extra) as header (header)}
            <PanelField
              label={header}
              note="your column"
              value={row.extra[header] ?? ""}
              limit={LIMITS.extra}
              readonly={readOnly}
              formula={isFormula(row, header)}
              save={edit(header)}
              useMine={mine(header)}
            />
          {/each}
          {#if history && snapshot}
            <PanelHistory labels={row.status} {snapshot} />
          {/if}
          {#if datesLine(row) !== ""}<p class="dates">{datesLine(row)}</p>{/if}
        </div>
        <footer role="status" aria-live="polite">
          {#if footer === "Saved"}✓&nbsp;{/if}{footer}
        </footer>
      {/key}
    {/if}
  </div>
{/if}

<style>
  .panel {
    display: flex;
    flex-direction: column;
    background: var(--sh-surface);
    border-left: 1px solid var(--sh-line);
    z-index: 15; /* style-ok: above the board, below dialogs */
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
  .dates {
    margin: 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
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
