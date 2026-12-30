// @vitest-environment happy-dom
/** Excel PRD §7 and §8 in the popup. */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { fileProblem, notHere } from "@/backends/excel/problem";
import { toErrorInfo, type TrackerError } from "@/errors";
import { rowKey } from "@/tracker/keys";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NAME = "Job tracker 2026-12.xlsx";
const HINT =
  "Change the company or title to add a different role. To update this one, find it on the board.";

function mount(e?: TrackerError) {
  const s = settingsSnap({
    backend: "excel",
    source: { id: "f1", name: NAME },
    rows: [
      {
        ref: { key: rowKey("Acme", ""), rowNumber: 2 },
        company: "Acme",
        title: "",
        status: ["Applied"],
        extra: {},
      },
    ],
    loadedAt: new Date(2026, 11, 22, 14, 2).getTime(),
    ...(e ? { error: toErrorInfo(e), stale: true } : {}),
  });
  const rpc = vi.fn(async (m: string) =>
    m === "tracker.load" ? s : { status: "done", result: null },
  );
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files: { ask: vi.fn(async () => true) },
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: async () => {},
      drop: async () => {},
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    close: vi.fn(),
  };
  const { unmount } = render(Popup, { props: { services } });
  return { services, rpc, unmount };
}
const main = () => within(document.querySelector("main") as HTMLElement);
const type = async (company: string) =>
  fireEvent.input(await screen.findByLabelText(/^Company/), {
    target: { value: company },
  });

it("names the file in the header, cut names by tooltip", async () => {
  mount();
  expect((await main().findByText(NAME)).getAttribute("title")).toBe(NAME);
});

it("a problem: the message and Set up again, no form", async () => {
  const { services } = mount(fileProblem(NAME, "missing"));
  expect((await screen.findByRole("alert")).textContent).toBe(
    `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:02.`,
  );
  expect(screen.queryByLabelText(/^Company/)).toBeNull();
  await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
  expect(services.openOptions).toHaveBeenCalledWith(true, true);
});

it("a file this computer has never opened: which one, and Set up tracker", async () => {
  const { services } = mount(notHere(NAME));
  expect(
    await main().findByText(
      `Your tracker is the Excel file “${NAME}”. Open it on this computer.`,
    ),
  ).toBeTruthy();
  await fireEvent.click(screen.getByRole("button", { name: "Set up tracker" }));
  expect(services.openOptions).toHaveBeenCalledWith(true);
});

it("a duplicate points to the board and offers no sheet", async () => {
  mount();
  await type("Acme");
  expect(main().getByText(HINT)).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain(HINT);
  expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
});

it("after an add, Add another is the one filled button", async () => {
  mount();
  await type("Globex");
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
  const again = await screen.findByRole("button", { name: "Add another" });
  const buttons = document.querySelectorAll(".pp-footer button");
  expect([...buttons]).toEqual([again]);
  expect(again.classList.contains("primary")).toBe(true);
});

it("watches the file while it is open", async () => {
  vi.useFakeTimers();
  const { rpc, unmount } = mount();
  await vi.advanceTimersByTimeAsync(2000);
  const polls = () => rpc.mock.calls.filter((c) => c[0] === "tracker.poll");
  expect(polls()).toHaveLength(2);
  unmount();
  await vi.advanceTimersByTimeAsync(2000);
  expect(polls()).toHaveLength(2);
});
