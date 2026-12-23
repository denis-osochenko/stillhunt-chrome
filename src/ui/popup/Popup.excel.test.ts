// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { FILE_DUPLICATE_HINT } from "@/ui/job-form/types";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
});

const NAME = "Job tracker 2026-12.xlsx";
const excel = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: NAME, id: "f1" },
    ...over,
  });
const lost = (code: "FileAccess" | "FileProblem" | "NoFile", message = "x") =>
  excel({
    readOnly: true,
    loadedAt: new Date(2026, 11, 23, 14, 2).getTime(),
    error: { code, message },
  });

const inMain = () => within(document.querySelector("main") as HTMLElement);

function mountPopup(s: TrackerSnapshot, allow = vi.fn(async () => true)) {
  const rpc = vi.fn(async (method: string) =>
    method === "tracker.load" ? s : { status: "done", result: null },
  );
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openSetUpAgain: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    files: { allow },
    close: vi.fn(),
  };
  const view = render(Popup, { props: { services } });
  return { services, rpc, allow, view };
}

async function add(company: string): Promise<void> {
  await fireEvent.input(await screen.findByPlaceholderText("Company"), {
    target: { value: company },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
}

const inserts = (rpc: ReturnType<typeof vi.fn>) =>
  rpc.mock.calls.filter(([m]) => m === "tracker.insertRow");

describe("Popup with an Excel tracker", () => {
  it("reads the file on opening and names it as plain text", async () => {
    const { rpc } = mountPopup(excel());
    await screen.findByPlaceholderText("Company");
    expect(rpc).toHaveBeenCalledWith("tracker.load", undefined);
    expect(screen.getByTitle(NAME).textContent).toBe(NAME);
  });

  it("adds after asking for the file; the added view has one button and no Open sheet", async () => {
    const { rpc, allow } = mountPopup(excel());
    await add("Acme");
    const again = await screen.findByRole("button", { name: "Add another" });
    expect(allow).toHaveBeenCalledWith("f1");
    expect(inserts(rpc)).toHaveLength(1);
    expect(again.classList.contains("primary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("without access shows the form as usual; a refusal keeps what was typed", async () => {
    const allow = vi.fn(async () => false);
    const { rpc, services } = mountPopup(lost("FileAccess"), allow);
    await add("Acme");
    await until(() =>
      expect(document.body.textContent).toContain(
        `has no access to “${NAME}”, so the job was not added.`,
      ),
    );
    expect(inserts(rpc)).toHaveLength(0);
    expect(screen.getByPlaceholderText<HTMLInputElement>("Company").value).toBe(
      "Acme",
    );
    expect(services.drafts.write).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ company: "Acme" }),
    );
  });

  it("Open board asks for access in the click, and opens even when refused", async () => {
    const allow = vi.fn(async () => false);
    const { services } = mountPopup(lost("FileAccess"), allow);
    await screen.findByPlaceholderText("Company");
    await fireEvent.click(screen.getByRole("button", { name: "Open board" }));
    expect(allow).toHaveBeenCalledWith("f1");
    await until(() => expect(services.openBoard).toHaveBeenCalled());
  });

  it("a file problem: the reason and Set up again, no form", async () => {
    const { services } = mountPopup(
      lost("FileProblem", "Can't use “a.xlsx”: it can't be changed."),
    );
    const alert = await inMain().findByRole("alert");
    expect(alert.textContent).toBe(
      "Can't use “a.xlsx”: it can't be changed. Showing the copy from 14:02.",
    );
    expect(screen.queryByPlaceholderText("Company")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(services.openSetUpAgain).toHaveBeenCalled();
  });

  it("on a computer without the file: names it and offers set-up", async () => {
    const { services } = mountPopup(lost("NoFile"));
    expect(
      await inMain().findByText(
        `Your tracker is the Excel file “${NAME}”. Open it on this computer.`,
      ),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(services.openOptions).toHaveBeenCalledWith(true);
  });

  it("the duplicate notice has its own hint and no Open sheet", async () => {
    mountPopup(
      excel({
        rows: [
          {
            ref: { key: "a|", rowNumber: 2 },
            company: "Acme",
            title: "",
            status: [],
            extra: {},
          } as never,
        ],
      }),
    );
    await fireEvent.input(await screen.findByPlaceholderText("Company"), {
      target: { value: "Acme" },
    });
    expect(inMain().getByText(FILE_DUPLICATE_HINT.popup)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(
      FILE_DUPLICATE_HINT.popup,
    );
  });
});
