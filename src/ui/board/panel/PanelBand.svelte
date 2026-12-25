<!-- board HLD §7 Panel: the band over the card's fields: column, sheet link, close, Company, Title and Link. -->
<script lang="ts">
  import type { TrackerRow } from "@/tracker/types";
  import type { EditResult } from "../state/edits";
  import PanelField from "./PanelField.svelte";
  import type { CheckResult } from "./field-edit.svelte";
  import {
    COMPANY_REQUIRED,
    LIMITS,
    panelNotes,
    type PanelNotes,
  } from "./panel-text";
  import { isFormula } from "./cell-rules";

  type Save = (
    text: string,
    expected: string,
    at?: string,
  ) => Promise<EditResult>;

  let {
    column,
    url,
    row,
    readOnly,
    duplicateOf,
    save,
    useMine,
    onclose,
    notes = panelNotes(null),
  }: {
    column: string;
    url: string | null;
    row: TrackerRow;
    readOnly: boolean;
    /** The notes in the tracker's words (PRD §8.2). */
    notes?: PanelNotes;
    duplicateOf: (field: "company" | "title") => (text: string) => CheckResult;
    save: (header: string) => Save;
    useMine: (header: string) => (text: string) => Promise<EditResult>;
    onclose: () => void;
  } = $props();

  const checkCompany = (text: string): CheckResult =>
    text.trim() === ""
      ? { error: COMPANY_REQUIRED }
      : duplicateOf("company")(text);
</script>

<div class="band">
  <div class="top">
    <span class="col">{column}</span>
    {#if url !== null}
      <a href={url} target="_blank" rel="noreferrer">Open row in sheet ↗</a>
    {/if}
    <button
      type="button"
      class="x"
      aria-label="Close"
      title="Close"
      onclick={onclose}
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
      {notes}
      formula={isFormula(row, "Company")}
      check={checkCompany}
      save={save("Company")}
      useMine={useMine("Company")}
    />
  </div>
  <PanelField
    band
    label="Title"
    value={row.title}
    limit={LIMITS.Title}
    readonly={readOnly}
    {notes}
    formula={isFormula(row, "Title")}
    check={duplicateOf("title")}
    save={save("Title")}
    useMine={useMine("Title")}
  />
  <PanelField
    band
    link
    label="Link"
    value={row.link ?? ""}
    limit={LIMITS.Link}
    readonly={readOnly}
    {notes}
    formula={isFormula(row, "Link")}
    save={save("Link")}
    useMine={useMine("Link")}
  />
</div>

<style>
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
</style>
