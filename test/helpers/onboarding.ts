import { fireEvent, render, screen } from "@testing-library/svelte";
import { vi } from "vitest";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { trackerTitle } from "@/tracker/title";
import type { SiteServices } from "@/ui/shared/site-access";
import type { ExcelFiles } from "@/ui/shared/excel-files";
import { fakeExcelFiles, fakeSiteServices } from "@@/test/helpers/services";
import { SERVICES_KEY, type Services } from "@/ui/shared/services";
import { createOnboarding } from "@/ui/onboarding/controller.svelte";
import Onboarding from "@/ui/onboarding/Onboarding.svelte";

export const PICKER_COPY =
  "The file picker didn't load. Check your connection and try again.";
export const defaultTitle = trackerTitle(new Date());

export function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "Job tracker", id: "sheet123" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

/** Signed out until the interactive call succeeds; then the silent call returns its token. */
export function signedOut(interactive: () => unknown) {
  let token: unknown = null;
  return vi.fn(async (i: boolean) => {
    if (i) return (token = await interactive());
    if (token === null) throw new TrackerError("AuthExpired", "Signed out");
    return token;
  });
}

export type Setup = {
  rpc?: ReturnType<typeof vi.fn>;
  getToken?: ReturnType<typeof vi.fn>;
  spreadsheet?: ReturnType<typeof vi.fn>;
  folder?: ReturnType<typeof vi.fn>;
  signOut?: ReturnType<typeof vi.fn>;
  sites?: SiteServices;
  files?: ExcelFiles;
  extra?: Record<string, unknown>;
};

export const TRACKER_PREVIEW = {
  tab: "Tracker",
  isTracker: true,
  missingColumns: [],
  missingTabs: [],
  dataRows: 0,
  canEdit: true,
  /** The file's tracker id: the id the open keeps its handle under. */
  trackerId: "id1",
};

export const created = () => ({ snapshot: snap(), folderMoveFailed: false });

export function setup(over: Setup = {}) {
  const rpc =
    over.rpc ??
    vi.fn(async (method: string) =>
      method === "tracker.create"
        ? created()
        : method === "tracker.inspect"
          ? { ...TRACKER_PREVIEW }
          : snap(),
    );
  // Signed out by default: the silent check rejects, the interactive call succeeds.
  const getToken = over.getToken ?? signedOut(() => "tok");
  const spreadsheet = over.spreadsheet ?? vi.fn();
  const folder = over.folder ?? vi.fn();
  const signOut = over.signOut ?? vi.fn(async () => {});
  const sites = over.sites ?? fakeSiteServices();
  const files = over.files ?? fakeExcelFiles();
  const services = {
    sites,
    rpc,
    auth: { getToken, signOut },
    pick: { spreadsheet, folder },
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
    files,
  };
  const { unmount } = render(Onboarding, {
    props: { ...over.extra },
    context: new Map([[SERVICES_KEY, services]]),
  } as never);
  return { rpc, getToken, spreadsheet, folder, signOut, sites, files, unmount };
}

/** Renders set-up and takes the Google Sheets card: the storage choice comes first (excel PRD §4.1). */
export async function setupGoogle(over: Setup = {}) {
  const s = setup(over);
  await click("Google Sheets");
  return s;
}

export const click = async (name: RegExp | string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

/** Passes the job sites step (shown after create/open) and waits for the done step. */
export const skipSites = async () => {
  await click("Continue");
  await screen.findByText(/All set|Connected, but not loaded/);
};

/** The fakes of a controller set-up: every service the controller calls. */
export type Fakes = {
  sites: SiteServices;
  rpc: ReturnType<typeof vi.fn>;
  getToken: ReturnType<typeof vi.fn>;
  spreadsheet: ReturnType<typeof vi.fn>;
  folder: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
  files: ExcelFiles;
};

export function controllerSetup(
  over: Partial<Fakes> = {},
  opts: Parameters<typeof createOnboarding>[1] = {},
) {
  const fakes: Fakes = {
    rpc:
      over.rpc ??
      vi.fn(async (method: string) =>
        method === "tracker.create"
          ? { snapshot: snap(), folderMoveFailed: false }
          : method === "tracker.inspect"
            ? { ...TRACKER_PREVIEW }
            : snap(),
      ),
    sites: over.sites ?? fakeSiteServices(),
    getToken: over.getToken ?? vi.fn(async () => "tok"),
    spreadsheet: over.spreadsheet ?? vi.fn(),
    folder: over.folder ?? vi.fn(),
    signOut: over.signOut ?? vi.fn(async () => {}),
    files: over.files ?? fakeExcelFiles(),
  };
  const services = {
    rpc: fakes.rpc,
    auth: { getToken: fakes.getToken, signOut: fakes.signOut },
    pick: { spreadsheet: fakes.spreadsheet, folder: fakes.folder },
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
    sites: fakes.sites,
    files: fakes.files,
  } as unknown as Services;
  const ctl = createOnboarding(services, opts);
  return { ctl, ...fakes };
}

/** Signed out until the interactive call succeeds, like the real auth. */
export function signedOutToken() {
  let signedIn = false;
  return vi.fn(async (interactive: boolean) => {
    if (interactive) {
      signedIn = true;
      return "tok";
    }
    if (!signedIn) throw new TrackerError("AuthExpired", "Signed out");
    return "tok";
  });
}
