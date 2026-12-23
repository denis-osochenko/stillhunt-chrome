import { render } from "@testing-library/svelte";
import type { Component } from "svelte";
import { vi } from "vitest";
import { SERVICES_KEY, type Services } from "@/ui/shared/services";
import type { SiteServices } from "@/ui/shared/site-access";
import type { PickedTrackerFile, TrackerFiles } from "@/ui/files/tracker-files";

export const ABOUT = {
  version: "1.2.3",
  privacyUrl: "https://example.test/privacy.html",
  issuesUrl: "https://example.test/issues",
};

/** Fake site services: nothing granted, empty record, choose done; every method is a recording vi.fn. */
export function fakeSiteServices(
  over: Partial<SiteServices> = {},
): SiteServices {
  return {
    grant: vi.fn(async () => false),
    granted: vi.fn(async () => false),
    watchGrants: vi.fn(() => () => {}),
    read: vi.fn(async () => ({})),
    watch: vi.fn(() => () => {}),
    choose: vi.fn(async () => ({ status: "done" as const, result: null })),
    dismiss: vi.fn(async () => {}),
    ...over,
  };
}

/** A picked file that Chrome lets the extension change. */
export const pickedFile = (
  over: Partial<PickedTrackerFile> = {},
): PickedTrackerFile => ({
  id: "file-id-0001",
  name: "Jobs.xlsx",
  allow: vi.fn(async () => true),
  adopt: vi.fn(async () => over.id ?? "file-id-0001"),
  ...over,
});

/** Fake file services: supported, dialogs closed, access given. */
export function fakeTrackerFiles(
  over: Partial<TrackerFiles> = {},
): TrackerFiles {
  return {
    supported: () => true,
    create: vi.fn(async () => null),
    open: vi.fn(async () => null),
    allow: vi.fn(async () => true),
    ...over,
  };
}

/** A Services object whose pieces can be replaced one by one. */
export function fakeServices(over: Partial<Services> = {}): Services {
  return {
    rpc: vi.fn() as never,
    auth: {
      getToken: vi.fn(async () => "tok"),
      signOut: vi.fn(async () => {}),
    },
    pick: { spreadsheet: vi.fn(), folder: vi.fn() },
    snapshots: {
      read: vi.fn(async () => null),
      subscribe: vi.fn(() => () => {}),
    },
    health: {
      read: vi.fn(async () => []),
      subscribe: vi.fn(() => () => {}),
    },
    sites: fakeSiteServices(),
    files: fakeTrackerFiles(),
    about: ABOUT,
    ...over,
  };
}

/**
 * Renders a section the way the page does: services from context, the rest as props.
 * `rpc`, `signOut` and `getToken` in `props` go to the context.
 */
export function renderSection(
  component: Component<never>,
  props: Record<string, unknown> = {},
  services: Partial<Services> = {},
) {
  const { rpc, signOut, getToken, ...rest } = props;
  const base = fakeServices(services);
  const merged: Services = {
    ...base,
    rpc: (rpc ?? base.rpc) as Services["rpc"],
    auth: {
      getToken: (getToken ??
        base.auth.getToken) as Services["auth"]["getToken"],
      signOut: (signOut ?? base.auth.signOut) as Services["auth"]["signOut"],
    },
  };
  return render(
    component as never,
    {
      props: rest,
      context: new Map([[SERVICES_KEY, merged]]),
    } as never,
  );
}
