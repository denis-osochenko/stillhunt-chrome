/** add-page HLD §5, board HLD §8.5, §10: the add form's state, validation, duplicate check, draft and submit. */
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { resolveDefaultStatus } from "@/tracker/settings";
import { findRow, type NewRow } from "@/tracker/rows";
import { currentLabel } from "@/tracker/status";
import {
  labelCategory,
  labelColour,
  toneFromColour,
  type Tone,
} from "@/tracker/tone";
import type { RowRef } from "@/tracker/types";
import { describeError } from "@/ui/shared/error-text";
import { formatDate } from "./date";
import {
  type DraftAdapter,
  type Field,
  type JobFormStatus,
  type Draft,
} from "./types";

const DRAFT_DELAY_MS = 200;
const QUEUED_TEXT =
  "Saved here. It will be added when the tracker is reachable.";

export interface JobFormDeps {
  rpc: typeof callRpc;
  snapshot: () => TrackerSnapshot | null;
  draft: DraftAdapter;
  /** Link for an empty form; status "" means the sheet's default status. */
  prefill: { link: string; status: string };
  /**
   * Runs inside the click, before anything is awaited (excel LLD §9): null to go
   * on at once, else resolves to why the add cannot happen, or null.
   */
  beforeSubmit?: () => Promise<string | null> | null;
  /** Called with the row sent, once it was written or queued. */
  onSubmitted?: (row: NewRow) => void;
}

/** What a finished add (done or queued) hands back. */
interface Submitted {
  outcome: WriteOutcome;
  row: NewRow;
}

/** The written row's reference, when the outcome carries one. */
export const rowRefOf = (o: WriteOutcome): RowRef | null => {
  if (o.status !== "done") return null;
  const r = o.result as Partial<RowRef> | null;
  return r && typeof r.key === "string" && typeof r.rowNumber === "number"
    ? (r as RowRef)
    : null;
};

export function createJobForm(deps: JobFormDeps) {
  const { rpc, draft, prefill } = deps;

  let adding = $state(false);
  let result = $state<JobFormStatus | null>(null);
  let notesOpen = $state(false);
  let linkEdited = false;
  // Edits not yet in the stored draft; a finished or cleared form is never written back.
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const form = $state<Record<Field, string>>({
    company: "",
    title: "",
    link: "",
    status: "",
    salary: "",
    notes: "",
  });

  const snap = () => deps.snapshot();
  // add-page HLD §5: the sheet's category colour is the only source of a status tone.
  const toneOf = (label: string): Tone | null =>
    toneFromColour(
      labelColour(
        snap()?.schema?.labels ?? [],
        snap()?.schema?.categories ?? [],
        label,
      ),
    );
  const labels = $derived((snap()?.schema?.labels ?? []).map((l) => l.label));
  // The sheet category a status label is listed under; the In progress fallback for
  // empty or unknown ones, undefined only when the sheet has no such category.
  const groupOf = (label: string): string | undefined =>
    labelCategory(
      snap()?.schema?.labels ?? [],
      snap()?.schema?.categories ?? [],
      label,
    )?.name;
  const defaultStatus = () =>
    prefill.status !== ""
      ? prefill.status
      : (resolveDefaultStatus(snap()?.schema ?? null).label ?? "");

  const duplicate = $derived.by(() => {
    const company = form.company.trim();
    const s = snap();
    if (company === "" || s === null) return undefined;
    return findRow(s.rows, company, form.title.trim());
  });

  const duplicateText = (label?: string, date?: string) => {
    let t = label ? `Already in tracker: ${label}` : "Already in tracker";
    if (date) t += ` · added ${formatDate(date)}`;
    return t;
  };

  const status = $derived.by<JobFormStatus>(() => {
    if (adding) return { kind: "adding", text: "Adding…" };
    if (duplicate) {
      const label = currentLabel(duplicate.status);
      return {
        kind: "duplicate",
        text: duplicateText(label, duplicate.addedOn),
      };
    }
    return result ?? { kind: "idle", text: "" };
  });

  const canSubmit = $derived(
    !adding && form.company.trim() !== "" && duplicate === undefined,
  );

  function writeDraft() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (adding || !dirty) return;
    dirty = false;
    void draft.write(draftNow()).catch(() => {});
  }

  const draftNow = (): Draft => ({
    company: form.company,
    title: form.title,
    link: form.link,
    linkEdited,
    status: form.status,
    salary: form.salary,
    notes: form.notes,
    updatedAt: Date.now(),
  });

  /** Back to an empty form: Link and Status from the prefill. */
  function reset() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    form.company = "";
    form.title = "";
    form.salary = "";
    form.notes = "";
    form.link = prefill.link;
    form.status = defaultStatus();
    linkEdited = false;
    notesOpen = false;
    dirty = false;
  }

  const dropDraft = () => draft.drop().catch(() => {});

  /** Fills the form from the stored draft, else from the prefill. */
  async function init(): Promise<void> {
    let d = await draft.read().catch(() => null);
    // A sent add that did arrive leaves nothing to restore.
    const rows = snap()?.rows ?? [];
    if (d?.sent && findRow(rows, d.company.trim(), d.title.trim())) {
      d = null;
      void dropDraft();
    }
    if (d) {
      form.company = d.company;
      form.title = d.title;
      form.status = labels.includes(d.status) ? d.status : "";
      form.salary = d.salary;
      form.notes = d.notes;
      notesOpen = d.notes !== "";
      linkEdited = d.linkEdited;
      form.link = d.linkEdited ? d.link : prefill.link;
    } else {
      form.link = prefill.link;
      form.status = defaultStatus();
    }
  }

  function setField(name: Field, value: string) {
    form[name] = value;
    if (name === "link") linkEdited = true;
    dirty = true;
    result = null;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(writeDraft, DRAFT_DELAY_MS);
  }

  /** Runs `beforeSubmit`: true at once when there is nothing to ask. */
  function cleared(): true | Promise<boolean> {
    const asking = deps.beforeSubmit?.() ?? null;
    if (asking === null) return true;
    writeDraft(); // the browser's question may close the popup
    adding = true;
    result = null;
    return asking
      .catch((e) => describeError(e).message)
      .then((refusal) => {
        adding = false;
        if (refusal === null) return true;
        result = { kind: "failed", text: refusal };
        dirty = true;
        writeDraft();
        return false;
      });
  }

  /** Adds the row. Resolves with the outcome when it was written or queued, else null (the form stays). */
  async function submit(): Promise<Submitted | null> {
    if (!canSubmit) return null;
    const row: NewRow = {
      company: form.company.trim(),
      title: form.title.trim(),
    };
    for (const k of ["link", "status", "salary", "notes"] as const) {
      const v = form[k].trim();
      if (v !== "") row[k] = v;
    }
    const asked = cleared();
    if (asked !== true && !(await asked)) return null;
    // A queued add drops the draft first: a popup closed during it must not
    // bring it back. A file is saved or not, so its draft stays until it is.
    const toFile = snap()?.backend === "excel";
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    let keep = false;
    let submitted: Submitted | null = null;
    adding = true;
    result = null;
    try {
      if (toFile)
        await draft.write({ ...draftNow(), sent: true }).catch(() => {});
      else await dropDraft();
      const out = await rpc("tracker.insertRow", row);
      if (out.status === "done") {
        if (toFile) await dropDraft();
        submitted = { outcome: out, row };
        deps.onSubmitted?.(row);
        result = {
          kind: "added",
          text: `Added to ${snap()?.source?.name ?? "the tracker"}.`,
        };
        reset();
      } else if (out.status === "queued") {
        submitted = { outcome: out, row };
        deps.onSubmitted?.(row);
        result = { kind: "queued", text: QUEUED_TEXT };
        reset();
      } else if (out.error.code === "Duplicate") {
        result = { kind: "duplicate", text: duplicateText() };
        keep = true;
      } else {
        result = { kind: "failed", text: describeError(out.error).message };
        keep = true;
      }
    } catch (e) {
      result = { kind: "failed", text: describeError(e).message };
      keep = true;
    } finally {
      adding = false;
    }
    // The form stays, so its draft comes back.
    if (keep) {
      dirty = true;
      writeDraft();
    }
    return submitted;
  }

  function clear() {
    reset();
    result = null;
    void dropDraft();
  }

  /** Empty form again, outcome forgotten. */
  function addAnother() {
    result = null;
    reset();
  }

  return {
    form,
    get labels() {
      return labels;
    },
    get status() {
      return status;
    },
    get canSubmit() {
      return canSubmit;
    },
    get notesOpen() {
      return notesOpen;
    },
    openNotes: () => {
      notesOpen = true;
    },
    /** Tone of a status label's dot and pill, from its category's sheet colour; null is neutral. */
    statusTone: toneOf,
    /** The sheet category a status label belongs to (its group in the status list); the In progress fallback for empty or unknown ones, undefined only when the sheet has no In progress category. */
    statusGroup: groupOf,
    /** The tracker row matching the form's Company and Title; null when there is none. */
    get duplicateRow() {
      if (!duplicate) return null;
      const label = currentLabel(duplicate.status) ?? "";
      return {
        label,
        tone: toneOf(label),
        added: duplicate.addedOn ? formatDate(duplicate.addedOn) : "",
      };
    },
    init,
    setField,
    submit,
    clear,
    addAnother,
    /** Writes the draft now (the host is closing). */
    flush: writeDraft,
  };
}
