/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "../../service/snapshot";
import type { Draft } from "../../service/drafts";
import { resolveDefaultStatus } from "../../tracker/settings";
import { findRow, type NewRow } from "../../tracker/rows";
import { canWrite } from "../access";
import { currentLabel } from "../../tracker/status";
import { describeError } from "../errors";
import { labelColour, toneFromColour, type Tone } from "../../tracker/tone";
import { formatDate } from "./date";
import type { PopupServices } from "./services";

export type View =
  "loading" | "setup" | "signin" | "readonly" | "form" | "added";
export type StatusKind =
  "idle" | "duplicate" | "adding" | "added" | "queued" | "failed";
export interface PopupStatus {
  kind: StatusKind;
  text: string;
}
/** The row just written, for the confirmation view. */
export interface AddedRow {
  company: string;
  title: string;
  status: string;
  tone: Tone | null;
  /** Host of the link, "" without one. */
  host: string;
}
export type Field =
  "company" | "title" | "link" | "status" | "salary" | "notes";

export const DUPLICATE_HINT =
  "Change the company or title to add a different role. To update this one, edit its row in the sheet.";
const DRAFT_DELAY_MS = 200;
const QUEUED_TEXT =
  "Saved here. It will be added when the tracker is reachable.";

/** Host of a link typed with or without a scheme ("localhost:3000/x" has none); "" when it is no address. */
export const hostOf = (link: string): string => {
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

const pageUrl = (url: string | undefined): string =>
  url !== undefined && /^https?:\/\//i.test(url) ? url : "";

export function createPopup(services: PopupServices) {
  const { rpc, drafts } = services;

  let ready = $state(false);
  let snapshot = $state<TrackerSnapshot | null>(null);
  let tab: { id: number; url: string } | null = null;
  let adding = $state(false);
  let result = $state<PopupStatus | null>(null);
  let written = $state<AddedRow | null>(null);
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
  let unsubscribe: (() => void) | undefined;

  const view = $derived<View>(
    !ready
      ? "loading"
      : written !== null
        ? "added"
        : snapshot === null || snapshot.backend === null
          ? "setup"
          : snapshot.error?.code === "AuthExpired"
            ? "signin"
            : !canWrite(snapshot)
              ? "readonly"
              : "form",
  );

  // add-page HLD §5: the sheet's category colour is the only source of a status tone.
  const toneOf = (label: string): Tone | null =>
    toneFromColour(
      labelColour(
        snapshot?.schema?.labels ?? [],
        snapshot?.schema?.categories ?? [],
        label,
      ),
    );
  const labels = $derived((snapshot?.schema?.labels ?? []).map((l) => l.label));
  // The sheet category a status label is listed under; none for an uncategorised label.
  const groupOf = (label: string): string | undefined => {
    const c = snapshot?.schema?.labels.find((l) => l.label === label)?.category;
    return c === undefined || c === "" ? undefined : c;
  };
  const defaultStatus = () =>
    resolveDefaultStatus(snapshot?.schema ?? null).label ?? "";

  const duplicate = $derived.by(() => {
    const company = form.company.trim();
    if (company === "" || snapshot === null) return undefined;
    return findRow(snapshot.rows, company, form.title.trim());
  });

  const duplicateText = (label?: string, date?: string) => {
    let t = label ? `Already in tracker: ${label}` : "Already in tracker";
    if (date) t += ` · added ${formatDate(date)}`;
    return t;
  };

  const status = $derived.by<PopupStatus>(() => {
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
    view === "form" &&
      !adding &&
      form.company.trim() !== "" &&
      duplicate === undefined,
  );

  function writeDraft() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (tab === null || adding || !dirty) return;
    dirty = false;
    const d: Draft = {
      company: form.company,
      title: form.title,
      link: form.link,
      linkEdited,
      status: form.status,
      salary: form.salary,
      notes: form.notes,
      updatedAt: Date.now(),
    };
    void drafts.write(tab.id, d).catch(() => {});
  }

  function reset() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    form.company = "";
    form.title = "";
    form.salary = "";
    form.notes = "";
    form.link = pageUrl(tab?.url);
    form.status = defaultStatus();
    linkEdited = false;
    notesOpen = false;
    dirty = false;
  }

  async function dropDraft() {
    if (tab !== null) await drafts.drop(tab.id).catch(() => {});
  }

  async function init(): Promise<void> {
    unsubscribe = services.snapshots.subscribe((s) => {
      snapshot = s;
    });
    const [snap, t] = await Promise.all([
      services.snapshots.read(),
      services.activeTab().catch(() => null),
    ]);
    // A push that arrived during the read is newer. No stored copy: ask the worker once.
    snapshot ??=
      snap ?? (await rpc("tracker.load", undefined).catch(() => null));
    tab = t;
    const draft = t === null ? null : await drafts.read(t.id).catch(() => null);
    const tabLink = pageUrl(t?.url);
    if (draft) {
      form.company = draft.company;
      form.title = draft.title;
      form.status = labels.includes(draft.status) ? draft.status : "";
      form.salary = draft.salary;
      form.notes = draft.notes;
      notesOpen = draft.notes !== "";
      linkEdited = draft.linkEdited;
      form.link = draft.linkEdited ? draft.link : tabLink;
    } else {
      form.link = tabLink;
      form.status = defaultStatus();
    }
    ready = true;
  }

  function setField(name: Field, value: string) {
    form[name] = value;
    if (name === "link") linkEdited = true;
    dirty = true;
    result = null;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(writeDraft, DRAFT_DELAY_MS);
  }

  async function submit(): Promise<void> {
    if (!canSubmit) return;
    const row: NewRow = {
      company: form.company.trim(),
      title: form.title.trim(),
    };
    for (const k of ["link", "status", "salary", "notes"] as const) {
      const v = form[k].trim();
      if (v !== "") row[k] = v;
    }
    // Drop the draft first: a popup closed during the add must not bring it back.
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    let keep = false;
    adding = true;
    result = null;
    try {
      await dropDraft();
      const out = await rpc("tracker.insertRow", row);
      const mark = () => {
        written = {
          company: row.company,
          title: row.title,
          status: row.status ?? "",
          tone: toneOf(row.status ?? ""),
          host: hostOf(row.link ?? ""),
        };
      };
      if (out.status === "done") {
        mark();
        result = {
          kind: "added",
          text: `Added to ${snapshot?.source?.name ?? "the tracker"}.`,
        };
        reset();
      } else if (out.status === "queued") {
        mark();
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
  }

  function clear() {
    reset();
    result = null;
    void dropDraft();
  }

  /** Back to an empty form, Link from the current tab. */
  function addAnother() {
    written = null;
    result = null;
    reset();
  }

  async function open(p: Promise<void>) {
    await p;
    services.close();
  }

  return {
    get view() {
      return view;
    },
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
    /** The row just written; the confirmation view shows while it is set. */
    get added() {
      return written;
    },
    get notesOpen() {
      return notesOpen;
    },
    openNotes: () => {
      notesOpen = true;
    },
    /** Tone of a status label's dot and pill, from its category's sheet colour; null is neutral. */
    statusTone: toneOf,
    /** The sheet category a status label belongs to (its group in the status list); undefined when it has none. */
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
    addAnother,
    get sheetName() {
      return snapshot?.source?.name ?? "";
    },
    init,
    setField,
    submit,
    clear,
    /** Writes the draft now (the popup is closing). */
    flush: writeDraft,
    destroy: () => unsubscribe?.(),
    setUp: () => open(services.openOptions(true)),
    signIn: () => open(services.openOptions(false)),
    openSettings: () => open(services.openOptions(false)),
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
