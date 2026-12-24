// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import App from "./App.svelte";

const notConfigured = settingsSnap({
  backend: null,
  source: null,
  schema: null,
  loadedAt: null,
  error: { code: "NotConfigured", message: "No tracker is connected yet." },
});
function optionsServices(over: {
  read?: () => Promise<TrackerSnapshot | null>;
  rpc?: ReturnType<typeof vi.fn>;
}) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const rpc = over.rpc ?? vi.fn(async () => settingsSnap());
  const services = fakeServices({
    rpc: rpc as never,
    snapshots: {
      read: over.read ?? (async () => null),
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
  });
  return { services, rpc, push: (s: TrackerSnapshot) => push(s) };
}

describe("Options loading", () => {
  it("an older read does not replace a pushed snapshot", async () => {
    let release!: (s: TrackerSnapshot) => void;
    const older = settingsSnap({
      source: { name: "Old", id: "1" },
      loadedAt: 1,
    });
    const { services, push } = optionsServices({
      read: () => new Promise((r) => (release = r)),
      rpc: vi.fn(async () => older),
    });
    render(App, { services, forceOnboarding: false } as never);
    push(settingsSnap({ source: { name: "Pushed", id: "2" }, loadedAt: 5 }));
    release(older);
    expect(await screen.findByText("Pushed")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
  });

  it("a failed first load shows the error and a retry", async () => {
    const rpc = vi
      .fn()
      .mockRejectedValueOnce(new Error("worker asleep"))
      .mockResolvedValue(settingsSnap());
    const { services } = optionsServices({ rpc });
    render(App, { services, forceOnboarding: false } as never);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Something went wrong/);
    await clickButton(/Try again/);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });

  it("a stale read that lands after a configured push does not send the page to onboarding", async () => {
    let release!: (s: TrackerSnapshot) => void;
    const { services, push } = optionsServices({
      read: () => new Promise((r) => (release = r)),
      rpc: vi.fn(async () => notConfigured),
    });
    services.auth.getToken = vi.fn(async () => {
      throw new Error("signed out");
    });
    render(App, { services, forceOnboarding: false } as never);
    push(settingsSnap({ loadedAt: 5 }));
    release(notConfigured);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });

  it("Sign out and disconnect signs out, calls tracker.disconnect and shows onboarding", async () => {
    const rpc = vi.fn(async (m: string) =>
      m === "tracker.disconnect" ? notConfigured : settingsSnap(),
    );
    const { services } = optionsServices({ rpc });
    // Signed out, so the Google Sheets card leads to sign-in.
    services.auth.getToken = vi.fn(async (interactive: boolean) => {
      if (!interactive) throw new Error("signed out");
      return "tok";
    });
    render(App, { services, forceOnboarding: false } as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /^Sign out and disconnect$/ }),
    );
    expect(services.auth.signOut).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    await fireEvent.click(
      await screen.findByRole("button", { name: "Google Sheets" }),
    );
    expect(
      await screen.findByRole("button", { name: /Sign in with Google/ }),
    ).toBeTruthy();
  });

  it("shows the footer on the settings page", async () => {
    const { services } = optionsServices({
      rpc: vi.fn(async () => settingsSnap()),
    });
    render(App, { services, forceOnboarding: false } as never);
    expect(await screen.findByText(/1\.2\.3/)).toBeTruthy();
  });
});
