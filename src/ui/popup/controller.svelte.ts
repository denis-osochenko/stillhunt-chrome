/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import {
  excelName,
  fileState,
  isExcel,
  POPUP_DUPLICATE_HINT_EXCEL,
  problemText,
  watchExcel,
} from "@/ui/shared/excel-tracker";
import { DUPLICATE_HINT } from "@/ui/job-form/types";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  | "loading"
  | "setup"
  | "signin"
  | "elsewhere"
  | "readonly"
  | "problem"
  | "form"
  | "added";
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
  // excel PRD §7.3: the stored Excel file is not opened on this computer (no handle here).
  let elsewhere = $state(false);
  let unsubscribe: (() => void) | undefined;
  let stopWatch: (() => void) | undefined;
  const siteNudge = createSiteNudge(services.sites, () => snapshot);

  /**
   * excel PRD §7.1: inside the click, asks Chrome for the file. The stored copy
   * is not trusted: after a browser restart it usually shows no error, yet
   * Chrome has withdrawn access. A read clears a stored withdrawal, so it runs
   * only when the copy shows one. A refusal throws.
   */
  async function askAccess(): Promise<void> {
    const id = snapshot?.source?.id;
    if (!isExcel(snapshot) || id === undefined) return;
    await services.files.allowAccess(id);
    if (fileState(snapshot)?.kind === "access")
      await rpc("tracker.reconnect", undefined);
  }

  /** Add asks for access first, so a refused add fails with the form kept (excel PRD §7.1). */
  const addRpc = ((name: string, params: unknown) => {
    if (name !== "tracker.insertRow" || !isExcel(snapshot))
      return rpc(name as never, params as never);
    return askAccess().then(() => rpc(name as never, params as never));
  }) as unknown as typeof rpc;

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
    rpc: addRpc,
    snapshot: () => snapshot,
    draft,
    prefill,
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

  const file = $derived(fileState(snapshot));

  const view = $derived<View>(
    !ready
      ? "loading"
      : written !== null
        ? "added"
        : snapshot === null || snapshot.backend === null
          ? "setup"
          : snapshot.error?.code === "AuthExpired"
            ? "signin"
            : elsewhere
              ? "elsewhere"
              : file?.kind === "problem"
                ? "problem"
                : file === null && !canWrite(snapshot)
                  ? "readonly"
                  : "form",
  );

  async function init(): Promise<void> {
    siteNudge.start();
    unsubscribe = services.snapshots.subscribe((s) => {
      snapshot = s;
    });
    stopWatch = watchExcel(
      () => isExcel(snapshot),
      () => rpc("tracker.refresh", undefined),
    );
    const [snap, t] = await Promise.all([
      services.snapshots.read(),
      services.activeTab().catch(() => null),
    ]);
    // A push that arrived during the read is newer. No stored copy: ask the worker once.
    snapshot ??=
      snap ?? (await rpc("tracker.load", undefined).catch(() => null));
    elsewhere = await missingHere();
    tab = t;
    prefill.link = pageUrl(t?.url);
    await jobForm.init();
    ready = true;
  }

  /** excel PRD §7.3: an Excel tracker whose file this computer holds no handle for. Unknown counts as held. */
  async function missingHere(): Promise<boolean> {
    const id = snapshot?.source?.id;
    if (!isExcel(snapshot) || id === undefined) return false;
    return !(await services.files.hasHandle(id).catch(() => true));
  }

  /** Back to an empty form, Link from the current tab. */
  function addAnother() {
    written = null;
    jobForm.addAnother();
  }

  /** The board, after the click has asked for an Excel file (excel PRD §7.1); a refusal still opens the board, which shows the Allow notice. */
  async function openBoardAsked(): Promise<void> {
    if (isExcel(snapshot)) await askAccess().catch(() => undefined);
    await services.openBoard();
  }

  async function open(p: Promise<void>) {
    await p;
    services.close();
  }

  return {
    get view() {
      return view;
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
    /** An Excel file: the popup shows no link to it (excel PRD §8.1). */
    get isExcel() {
      return isExcel(snapshot);
    },
    /** The duplicate notice's text for this tracker (excel PRD §8.2). */
    get duplicateHint() {
      return isExcel(snapshot) ? POPUP_DUPLICATE_HINT_EXCEL : DUPLICATE_HINT;
    },
    /** The file problem message of the problem view (excel PRD §7.2). */
    get problem() {
      return file?.kind === "problem"
        ? problemText(
            excelName(snapshot),
            file.reason,
            snapshot?.loadedAt ?? null,
          )
        : "";
    },
    init,
    setField: jobForm.setField,
    submit: async (): Promise<void> => {
      if (view === "form") await jobForm.submit();
    },
    clear: jobForm.clear,
    /** Writes the draft now (the popup is closing). */
    flush: jobForm.flush,
    destroy: () => {
      unsubscribe?.();
      stopWatch?.();
      siteNudge.stop();
    },
    /** The site to offer in the form view (PRD §9); null otherwise. */
    get nudge() {
      return view === "form" ? siteNudge.value : null;
    },
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
    setUp: () => open(services.openOptions(true)),
    signIn: () => open(services.openOptions(false)),
    openSettings: () => open(services.openOptions(false)),
    /**
     * Opens the Board view and closes the popup (board HLD §10). An Excel file
     * is asked for inside the click first (excel PRD §7.1); a refusal still
     * opens the board, which shows the Allow notice.
     */
    openBoard: () => open(openBoardAsked()),
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
