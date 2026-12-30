// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DisconnectSection from "./DisconnectSection.svelte";

afterEach(cleanup);
const none = settingsSnap({ backend: null, source: null });

function mount(over: Record<string, unknown> = {}) {
  const props = {
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => none),
    signOut: vi.fn(async () => undefined),
    getToken: vi.fn(async () => "tok"),
    ...over,
  };
  renderSection(DisconnectSection, props);
  return props;
}

it("forgets the file through the worker and never touches Google", async () => {
  const p = mount();
  expect(
    screen.getByText(
      `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/Google|Account/)).toBeNull();
  await clickButton("Disconnect");
  await until(() => expect(p.onDisconnected).toHaveBeenCalledWith(none));
  expect(p.rpc.mock.calls).toEqual([
    ["tracker.disconnect", { discardPending: false }],
  ]);
  expect(p.signOut).not.toHaveBeenCalled();
  expect(p.getToken).not.toHaveBeenCalled();
});

it("asks before changes that wait are lost", async () => {
  const p = mount({
    rpc: vi.fn(async (_: string, params: { discardPending: boolean }) => {
      if (!params.discardPending)
        throw Object.assign(new Error("x"), { code: "PendingWrites" });
      return none;
    }),
  });
  await clickButton("Disconnect");
  await screen.findByText(/^Some changes are not in the file yet\./);
  expect(p.onDisconnected).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent.trim()).toBe("Keep them");

  await clickButton("Keep them");
  expect(screen.queryByText(/^Some changes/)).toBeNull();
  expect(p.rpc).toHaveBeenCalledTimes(1);

  await clickButton("Disconnect");
  await screen.findByText(/^Some changes/);
  await clickButton("Discard and disconnect");
  await until(() => expect(p.onDisconnected).toHaveBeenCalledWith(none));
});

it("a failure says so and can be tried again", async () => {
  const p = mount({
    rpc: vi.fn(async () => {
      throw new Error("asleep");
    }),
  });
  await clickButton("Disconnect");
  await until(() =>
    expect(screen.getByRole("alert").textContent).toMatch(
      /Something went wrong/,
    ),
  );
  expect(p.onDisconnected).not.toHaveBeenCalled();
  expect(screen.getByRole("button")).toHaveProperty("disabled", false);
});

it("waits while the Tracker section works", () => {
  mount({ disabled: true });
  expect(screen.getByRole("button")).toHaveProperty("disabled", true);
});
