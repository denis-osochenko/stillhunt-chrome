// @vitest-environment happy-dom
/** The profile's synced settings reach a computer that had stored "no tracker" (excel PRD §7.3). */
import { PRODUCT_NAME } from "@/config";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeServices } from "@@/test/helpers/services";
import {
  emptySnapshot,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import { NOT_CONFIGURED } from "@/service/contract/outcomes";
import App from "./App.svelte";

afterEach(() => {
  cleanup();
  location.hash = "";
});

const counts = { pendingWrites: 0, droppedWrites: 0 };
const none = emptySnapshot(NOT_CONFIGURED, counts);
const notHere: TrackerSnapshot = {
  ...emptySnapshot({ code: "FileNotHere", message: "x" }, counts),
  backend: "excel",
  source: { id: "a", name: "Jobs 2026.xlsx" },
};
const sheets: TrackerSnapshot = {
  ...emptySnapshot({ code: "AuthExpired", message: "x" }, counts),
  backend: "google-sheets",
  source: { id: "s", name: "My sheet" },
};
const LINE = /Your tracker is the Excel file “Jobs 2026.xlsx”/;

/** A computer whose stored copy says "no tracker"; `current` is what the worker finds now. */
function mount(current: TrackerSnapshot, forceOnboarding: boolean) {
  const worker = { current, stored: none };
  let changed = (): void => {};
  const rpc = vi.fn(async () => worker.current);
  const services = fakeServices({
    rpc: rpc as never,
    connection: {
      subscribe: (cb) => {
        changed = cb;
        return () => {};
      },
    },
    snapshots: {
      read: async () => worker.stored,
      subscribe: () => () => {},
    },
  });
  render(App, { services, forceOnboarding } as never);
  return {
    rpc,
    arrive(s: TrackerSnapshot) {
      worker.current = s;
      changed();
    },
  };
}
const storageCard = () => screen.queryByRole("button", { name: "Excel file" });
const settled = () => new Promise((r) => setTimeout(r, 20));

describe.each([false, true])("forced set-up: %s", (forced) => {
  it("an Excel tracker synced before the page opened is named at once", async () => {
    mount(notHere, forced);
    await screen.findByText(LINE);
    expect(storageCard()).toBeNull();
  });

  it("a Google Sheets tracker synced before the page opened shows Settings, unless set-up was asked for", async () => {
    mount(sheets, forced);
    if (forced) await screen.findByRole("button", { name: "Excel file" });
    else await screen.findByRole("heading", { name: "Tracker" });
    expect(storageCard() !== null).toBe(forced);
  });

  it("settings that arrive at the first step move to Create or open", async () => {
    const t = mount(none, forced);
    await screen.findByRole("button", { name: "Excel file" });
    t.arrive(notHere);
    await screen.findByText(LINE);
  });

  it("a Google Sheets tracker that arrives at the first step ends set-up", async () => {
    const t = mount(none, forced);
    await screen.findByRole("button", { name: "Excel file" });
    t.arrive(sheets);
    await screen.findByRole("heading", { name: "Tracker" });
  });
});

it("a user who went further is not moved, also after Back", async () => {
  const t = mount(none, true);
  await fireEvent.click(
    await screen.findByRole("button", { name: "Excel file" }),
  );
  const create = () =>
    screen.queryByRole("button", { name: /Create a new tracker/ });
  await waitFor(() => expect(create()).not.toBeNull());
  t.arrive(notHere);
  await settled();
  expect(screen.queryByText(LINE)).toBeNull();
  await fireEvent.click(screen.getByRole("button", { name: "Back" }));
  t.arrive(sheets);
  await settled();
  expect(storageCard()).not.toBeNull();
  expect(
    screen.getByRole("heading", { name: `Set up ${PRODUCT_NAME}` }),
  ).toBeTruthy();
});

it("a user who goes further while the tracker loads is not moved either", async () => {
  const t = mount(none, true);
  const file = await screen.findByRole("button", { name: "Excel file" });
  let answer: (s: TrackerSnapshot) => void = () => {};
  t.rpc.mockImplementationOnce(() => new Promise((r) => (answer = r)));
  t.arrive(notHere);
  await fireEvent.click(file);
  await screen.findByRole("button", { name: /Create a new tracker/ });
  answer(notHere);
  await settled();
  expect(screen.queryByText(LINE)).toBeNull();
});
