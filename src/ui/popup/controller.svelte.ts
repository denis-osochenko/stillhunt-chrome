/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import {
  excelFileState,
  fileProblemText,
  isExcel,
} from "@/ui/shared/file-problem";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  "loading" | "setup" | "signin" | "readonly" | "form" | "added" | "file";
/** The row just written, for the confirmation view. */
export interface AddedRow {
  company: string;
  title: string;
  status: string;
  tone: Tone | null;
  /** Host of the link, "" without one. */
  host: string;
}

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
  let written = $state<AddedRow | null>(null);
  /** PRD §7.3: the Excel file's name when this computer has never opened it. */
  let excelNote = $state<string | null>(null);
  let unsubscribe: (() => void) | undefined;
  const siteNudge = createSiteNudge(services.sites, () => snapshot);

  // The popup's draft is per tab; without a tab there is nothing to keep.
  const draft: DraftAdapter = {
    read: async () => (tab === null ? null : drafts.read(tab.id)),
    write: async (d) => {
      if (tab !== null) await drafts.write(tab.id, d);
    },
    drop: async () => {
      if (tab !== null) await drafts.drop(tab.id);
    },
  };
  const prefill = { link: "", status: "" };
  const jobForm = createJobForm({
    rpc,
    snapshot: () => snapshot,
    draft,
    prefill,
    // PRD §7.1: the file's access is asked back in the add click; a refusal
    // keeps what was typed and says why.
    guard: async () => {
      const s = snapshot;
      if (!isExcel(s) || s.source === null) return true;
      let allowed = false;
      try {
        allowed = await services.requestAccess(s.source.id);
      } catch {
        allowed = false;
      }
      if (!allowed) {
        jobForm.accessRefused(
          `Chrome did not allow access to “${s.source.name}”. The job was not added.`,
        );
        return false;
      }
      return true;
    },
    onSubmitted: (row: NewRow) => {
      written = {
        company: row.company,
        title: row.title,
        status: row.status ?? "",
        tone: jobForm.statusTone(row.status ?? ""),
        host: hostOf(row.link ?? ""),
      };
    },
  });

  // PRD §7.1/§7.2: the Excel file's own states, read from the snapshot.
  const fileState = $derived(excelFileState(snapshot));

  const view = $derived<View>(
    !ready
      ? "loading"
      : written !== null
        ? "added"
        : snapshot === null || snapshot.backend === null || excelNote !== null
          ? "setup"
          : snapshot.error?.code === "AuthExpired"
            ? "signin"
            : fileState?.kind === "problem"
              ? // PRD §7.2: the file problem replaces the form; Set up again re-enters set-up.
                // PRD §7.1: withdrawn access keeps the form; the click asks for access back.
                "file"
              : !canWrite(snapshot)
                ? "readonly"
                : "form",
  );

  async function init(): Promise<void> {
    siteNudge.start();
    unsubscribe = services.snapshots.subscribe((s) => {
      snapshot = s;
    });
    const [snap, t, storage] = await Promise.all([
      services.snapshots.read(),
      services.activeTab().catch(() => null),
      rpc("tracker.storage", undefined).catch(() => null),
    ]);
    // PRD §7.3: an Excel file this computer never opened keeps set-up, with its line.
    if (storage !== null && storage.type === "excel-file" && !storage.hasFile) {
      excelNote = storage.name;
    }
    // A push that arrived during the read is newer. No stored copy: ask the worker once.
    snapshot ??=
      snap ?? (await rpc("tracker.load", undefined).catch(() => null));
    tab = t;
    prefill.link = pageUrl(t?.url);
    await jobForm.init();
    ready = true;
  }

  /** Back to an empty form, Link from the current tab. */
  function addAnother() {
    written = null;
    jobForm.addAnother();
  }

  async function open(p: Promise<void>) {
    await p;
    services.close();
  }

  return {
    get view() {
      return view;
    },
    /** PRD §7.3: the never-opened Excel file's name; null when it has one here. */
    get excelNote() {
      return excelNote;
    },
    /** The shared add form; the popup renders it in the form view. */
    jobForm,
    form: jobForm.form,
    get labels() {
      return jobForm.labels;
    },
    get status() {
      return jobForm.status;
    },
    get canSubmit() {
      return view === "form" && jobForm.canSubmit;
    },
    /** The row just written; the confirmation view shows while it is set. */
    get added() {
      return written;
    },
    get notesOpen() {
      return jobForm.notesOpen;
    },
    openNotes: jobForm.openNotes,
    statusTone: jobForm.statusTone,
    statusGroup: jobForm.statusGroup,
    get duplicateRow() {
      return jobForm.duplicateRow;
    },
    addAnother,
    get sheetName() {
      return snapshot?.source?.name ?? "";
    },
    /** True when the tracker is the Excel file (PRD §6, §8). */
    get excel() {
      return isExcel(snapshot);
    },
    /**
     * The §7.2 file-problem message the "file" view shows; "" when the file
     * is fine. Access withdrawn is not a problem: the form stays, and
     * "Add to tracker" asks in its click.
     */
    get fileProblemText() {
      const f = fileState;
      return f !== null && f.kind === "problem" ? fileProblemText(f) : "";
    },
    init,
    setField: jobForm.setField,
    /**
     * PRD §7.1: "Add to tracker" asks the file's access back in the click
     * (the guard above) before it writes; a refusal keeps what was typed.
     */
    submit: jobForm.submit,
    clear: jobForm.clear,
    /** Writes the draft now (the popup is closing). */
    flush: jobForm.flush,
    destroy: () => {
      unsubscribe?.();
      siteNudge.stop();
    },
    /** The site to offer in the form view (PRD §9); null otherwise. */
    get nudge() {
      return view === "form" ? siteNudge.value : null;
    },
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
    setUp: () => open(services.openOptions(true)),
    /**
     * PRD §7.2: "Set up again" after a file problem re-enters set-up at the
     * storage choice, like the board's and Settings' one.
     */
    setUpAgain: () => open(services.openOptions(true)),
    signIn: () => open(services.openOptions(false)),
    openSettings: () => open(services.openOptions(false)),
    /**
     * PRD §7.1: "Open board" asks the file's access back in the click. The
     * board opens either way: its own notice asks again in its click.
     */
    openBoard: async () => {
      const s = snapshot;
      if (isExcel(s) && s.source !== null) {
        try {
          await services.requestAccess(s.source.id);
        } catch {
          // The board's notice asks again in its own click.
        }
      }
      await open(services.openBoard());
    },
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
