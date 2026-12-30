// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DisconnectSection from "./DisconnectSection.svelte";

it("forgets the tracker without touching Google", async () => {
  const gone = settingsSnap({ backend: null, source: null });
  const p = {
    rpc: vi.fn(async () => gone),
    signOut: vi.fn(),
    onDisconnected: vi.fn(),
  };
  renderSection(DisconnectSection as never, p);
  expect(
    screen.getByText(
      `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
    ),
  ).toBeTruthy();
  await clickButton("Disconnect");
  expect(p.rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
  await until(() => p.onDisconnected.mock.calls.length === 1);
  expect(p.onDisconnected).toHaveBeenCalledWith(gone);
  expect(p.signOut).not.toHaveBeenCalled();
});

it("reports a failure and stays", async () => {
  renderSection(DisconnectSection as never, {
    rpc: vi.fn(async () => {
      throw new Error("boom");
    }),
  });
  await clickButton("Disconnect");
  await until(() =>
    screen.getByRole("alert").textContent?.includes("went wrong"),
  );
});
