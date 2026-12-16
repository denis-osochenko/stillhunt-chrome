import { render } from "@testing-library/svelte";
import type { Component } from "svelte";
import { vi } from "vitest";
import { SERVICES_KEY, type Services } from "../../src/ui/services";

export const ABOUT = {
  version: "1.2.3",
  privacyUrl: "https://example.test/privacy.html",
  issuesUrl: "https://example.test/issues",
};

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
      read: vi.fn(async () => null),
      subscribe: vi.fn(() => () => {}),
    },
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
