/** add-page HLD §5, board HLD §8.5, §10: the add form's state, validation, duplicate check, draft and submit. */
import type { callRpc } from "@/service/contract/tracker-rpc";
import type { TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { resolveDefaultStatus } from "@/tracker/settings";
import { findLabel } from "@/tracker/labels";
import { findRow, type NewRow } from "@/tracker/rows";
import { fold } from "@/tracker/keys";
import { currentLabel } from "@/tracker/status";
import {
  labelCategory,
  labelColour,
  toneFromColour,
  type Tone,
} from "@/tracker/tone";
import type { LabelDef, RowRef, TrackerSchema } from "@/tracker/types";
import { describeError } from "@/ui/shared/error-text";
import type { StatusQuery } from "@/ui/statuses/options";
import { newUnderFor, shownSchema, unlisted } from "@/ui/statuses/shown-schema";
import { formatDate } from "./date";
import {
  type DraftAdapter,
  type Field,
  type JobFormStatus,
  type Draft,
} from "./types";

const DRAFT_DELAY_MS = 200;
/** A file that cannot be used has a reason the user can do something about. */
const queuedText = (error: TrackerErrorInfo): string =>
  error.code === "FileProblem"
    ? `Saved here. ${describeError(error).message} The job will be added when the file can be used again.`
    : "Saved here. It will be added when the tracker is reachable.";

export interface JobFormDeps {
  rpc: typeof callRpc;
  snapshot: () => TrackerSnapshot | null;
  /** For a host that knows changes its snapshot lacks; by default the snapshot's shown schema. */
  shown?: () => TrackerSchema | null;
  draft: DraftAdapter;
  /** Link for an empty form; status "" means the sheet's default status. */
  prefill: { link: string; status: string };
  /** Runs first in a submit, inside the click; a text means the add failed with it. null: nothing to wait for. */
  prepare?: () => Promise<string | null> | null;
  /** Keeps the stored draft until the row is written: a host that closes meanwhile loses nothing. */
  keepDraft?: () => boolean;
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
  /** While the job is added its own waiting change lists the status: the note stays as it was sent. */
  let sentNote = $state("");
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
  /** The category picked for a status the tracker's list lacks (any-status HLD §4). */
  let newUnder = $state<string | undefined>(undefined);
  /** The statuses that exist, waiting changes included (any-status HLD §3.4). */
  const shown = $derived(deps.shown ? deps.shown() : shownSchema(snap()));
  const listed = (label: string): LabelDef | undefined =>
    findLabel(label, shown?.labels ?? []);
  /** The picked status as a list entry, while no list has it. */
  const picked = (): LabelDef | undefined =>
    newUnder === undefined || form.status === "" || listed(form.status)
      ? undefined
      : { label: form.status, category: newUnder };
  const known = (): LabelDef[] => {
    const own = picked();
    const labels = shown?.labels ?? [];
    return own ? [...labels, own] : labels;
  };
  // add-page HLD §5: the sheet's category colour is the only source of a status tone.
  const toneOf = (label: string): Tone | null =>
    toneFromColour(labelColour(known(), shown?.categories ?? [], label));
  const query = $derived.by<Omit<StatusQuery, "text">>(() => {
    const own = picked();
    const used = unlisted(snap(), shown);
    return {
      schema: shown ?? { labels: [], categories: [] },
      extras: own
        ? [...used.filter((d) => fold(d.label) !== fold(own.label)), own]
        : used,
      current: form.status,
      none: true,
    };
  });
  const newStatusNote = $derived.by(() => {
    const own = picked();
    if (!own) return "";
    const under = labelCategory(
      [own],
      shown?.categories ?? [],
      own.label,
    )?.name;
    return `New status. It joins your list${under === undefined ? "" : ` under ${under}`} when you add the job.`;
  });
  const defaultStatus = () =>
    prefill.status !== ""
      ? prefill.status
      : (resolveDefaultStatus(shown).label ?? "");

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
    const d: Draft = {
      company: form.company,
      title: form.title,
      link: form.link,
      linkEdited,
      status: form.status,
      ...(newUnder === undefined ? {} : { newUnder }),
      salary: form.salary,
      notes: form.notes,
      updatedAt: Date.now(),
    };
    void draft.write(d).catch(() => {});
  }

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
    newUnder = undefined;
    linkEdited = false;
    notesOpen = false;
    dirty = false;
  }

  const dropDraft = () => draft.drop().catch(() => {});

  /** any-status HLD §4: a new status keeps its category until the tracker's list has it. */
  function restoreStatus({ status, newUnder: under }: Draft) {
    const found = listed(status);
    if (found) {
      form.status = found.label;
      newUnder = newUnderFor(snap(), shown, found.label);
    } else if (status !== "" && under !== undefined) {
      form.status = status;
      newUnder = under;
    } else
      form.status = findLabel(status, unlisted(snap(), shown))?.label ?? "";
  }

  /** Fills the form from the stored draft, else from the prefill. */
  async function init(): Promise<void> {
    const d = await draft.read().catch(() => null);
    newUnder = undefined;
    if (d) {
      form.company = d.company;
      form.title = d.title;
      restoreStatus(d);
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
    if (name === "status") newUnder = undefined;
    if (name === "link") linkEdited = true;
    dirty = true;
    result = null;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(writeDraft, DRAFT_DELAY_MS);
  }

  /** A pick in the status field; `category` comes with an "add" row only. */
  function pickStatus(label: string, category?: string) {
    // A status that only waits to be saved keeps its category too: its change may be refused.
    const under =
      category === undefined && fold(label) === fold(form.status)
        ? newUnder
        : newUnderFor(snap(), shown, label, category);
    setField("status", label);
    newUnder = under;
    sentNote = newStatusNote;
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
    const chosen = newUnder; // with the row: the field can change while the add is prepared
    const keepDraft = deps.keepDraft?.() ?? false;
    if (keepDraft) writeDraft();
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    let keep = false;
    let submitted: Submitted | null = null;
    sentNote = newStatusNote;
    adding = true;
    result = null;
    try {
      const asked = deps.prepare?.();
      if (asked) {
        const refused = await asked;
        if (refused !== null) {
          result = { kind: "failed", text: refused };
          keep = true;
          return null;
        }
      }
      // Dropped first: a popup closed during the add must not bring it back.
      if (!keepDraft) await dropDraft();
      const under = newUnderFor(snap(), shown, row.status ?? "", chosen);
      const out = await rpc(
        "tracker.insertRow",
        under === undefined ? row : { ...row, newUnder: under },
      );
      if (out.status === "done") {
        submitted = { outcome: out, row };
        deps.onSubmitted?.(row);
        result = {
          kind: "added",
          text: `Added to ${snap()?.source?.name ?? "the tracker"}.`,
        };
        reset();
        if (keepDraft) await dropDraft();
      } else if (out.status === "queued") {
        submitted = { outcome: out, row };
        deps.onSubmitted?.(row);
        result = { kind: "queued", text: queuedText(out.error) };
        reset();
        if (keepDraft) await dropDraft(); // the queue has the job now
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
      // The form stays, so its draft comes back.
      if (keep) {
        dirty = true;
        writeDraft();
      }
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
    /** What the status picker lists. */
    get query() {
      return query;
    },
    get newUnder() {
      return newUnder;
    },
    /** The line under the status field; "" unless adding the job adds the status. */
    get newStatusNote() {
      return adding ? sentNote : newStatusNote;
    },
    pickStatus,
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
