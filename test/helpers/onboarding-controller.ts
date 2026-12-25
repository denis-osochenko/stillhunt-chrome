// Fakes and steps for the onboarding controller's tests.
import { expect, vi } from "vitest";
import { TrackerError } from "@/errors";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SiteServices } from "@/ui/shared/site-access";
import type { Services } from "@/ui/shared/services";
import { until as poll } from "@@/test/helpers/until";
import { fakeSiteServices } from "@@/test/helpers/services";
import { fakeFileServices } from "@@/test/fakes/excel/files";
import { createOnboarding } from "@/ui/onboarding/controller.svelte";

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

export function preview(over: Partial<TrackerPreview> = {}): TrackerPreview {
  return {
    tab: "Tracker",
    isTracker: true,
    missingColumns: [],
    missingTabs: [],
    dataRows: 0,
    canEdit: true,
    ...over,
  };
}

export type Fakes = {
  sites: SiteServices;
  rpc: ReturnType<typeof vi.fn>;
  getToken: ReturnType<typeof vi.fn>;
  spreadsheet: ReturnType<typeof vi.fn>;
  folder: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
};

export function setup(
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
            ? preview()
            : snap(),
      ),
    sites: over.sites ?? fakeSiteServices(),
    getToken: over.getToken ?? vi.fn(async () => "tok"),
    spreadsheet: over.spreadsheet ?? vi.fn(),
    folder: over.folder ?? vi.fn(),
    signOut: over.signOut ?? vi.fn(async () => {}),
  };
  const services = {
    rpc: fakes.rpc,
    auth: {
      getToken: fakes.getToken,
      signOut: fakes.signOut,
      hasAccount: vi.fn(async () => false),
    },
    files: fakeFileServices(),
    pick: { spreadsheet: fakes.spreadsheet, folder: fakes.folder },
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
    sites: fakes.sites,
  } as unknown as Services;
  const ctl = createOnboarding(services, opts);
  // These tests are about the Google side: enter it through its card.
  void ctl.chooseGoogle();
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

export const settle = () => poll(() => {});
export const until = (f: () => boolean) => poll(() => expect(f()).toBe(true));

export async function toChoice(over: Partial<Fakes> = {}, opts = {}) {
  const s = setup({ getToken: signedOutToken(), ...over }, opts);
  await until(() => !s.ctl.checking);
  await s.ctl.signIn();
  return s;
}
