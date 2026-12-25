// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { until } from "@@/test/helpers/until";
import { fakeFileServices, fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => cleanup());

const NAME = "Job tracker 2026-12.xlsx";
const REFUSED = `Allow access to “${NAME}” to see the latest copy and make changes.`;

const file = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: NAME, id: "f1" },
    ...over,
  });
const noAccess = () =>
  file({ readOnly: true, error: { code: "AccessNeeded", message: "x" } });
const REASON = `Can't use “${NAME}”: another program is using it.`;
const problem = () =>
  file({
    readOnly: true,
    loadedAt: new Date(2026, 11, 25, 14, 2).getTime(),
    error: { code: "FileProblem", message: REASON },
  });

function mount(s: TrackerSnapshot, over: Partial<PopupServices> = {}) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: {
      read: async () => s,
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
    sites: fakeSiteServices(),
    files: fakeFileServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return { services, push: (x: TrackerSnapshot) => push(x) };
}

const company = () => screen.findByLabelText(/^Company/);
const value = (el: Element) => (el as HTMLInputElement).value;
const type = async (text: string) =>
  fireEvent.input(await company(), { target: { value: text } });
const add = () =>
  fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
const button = (name: string) => screen.queryByRole("button", { name });
const inserts = (rpc: PopupServices["rpc"]) =>
  vi.mocked(rpc).mock.calls.filter((c) => c[0] === "tracker.insertRow");

describe("Popup, Excel file", () => {
  it("prepares the file and reads it when it opens", async () => {
    const { services } = mount(file());
    await company();
    expect(services.files.prepare).toHaveBeenCalledWith("f1");
    expect(services.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
  });

  it("without access shows the form, and Add asks in the click before it adds", async () => {
    let answer: (ok: boolean) => void = () => {};
    const files = fakeFileServices({
      requestAccess: vi.fn(
        () => new Promise<boolean>((r) => (answer = r)) as Promise<boolean>,
      ),
    });
    const { services } = mount(noAccess(), { files });
    await type("Globex");
    void add();
    // Asked synchronously, inside the click.
    expect(files.requestAccess).toHaveBeenCalledWith("f1");
    expect(inserts(services.rpc)).toHaveLength(0);
    answer(true);
    await until(() => expect(inserts(services.rpc)).toHaveLength(1));
  });

  it("refused access: nothing is added, the reason names the file, the text stays", async () => {
    const files = fakeFileServices({
      requestAccess: vi.fn(async () => false),
    });
    const { services } = mount(noAccess(), { files });
    await type("Globex");
    await add();
    expect(await screen.findByText(REFUSED, { selector: "p" })).toBeTruthy();
    expect(inserts(services.rpc)).toHaveLength(0);
    expect(value(await company())).toBe("Globex");
    expect(services.drafts.write).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ company: "Globex" }),
    );
    expect(services.drafts.drop).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "Open board asks in the click and opens the board (granted: %s)",
    async (granted) => {
      const files = fakeFileServices({
        requestAccess: vi.fn(async () => granted),
      });
      const { services } = mount(noAccess(), { files });
      await company();
      void fireEvent.click(screen.getByRole("button", { name: "Open board" }));
      expect(files.requestAccess).toHaveBeenCalledWith("f1");
      await until(() => expect(services.openBoard).toHaveBeenCalled());
    },
  );

  it("a file problem shows the reason and Set up again, without a form", async () => {
    const { services } = mount(problem());
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${REASON} Showing the copy from 14:02.`,
    );
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(services.openOptions).toHaveBeenCalledWith(true, true);
  });

  it("keeps the form and the text after its own add failed, also while typing on", async () => {
    let fail: () => void = () => {};
    const rpc = vi.fn(async (method: string) => {
      if (method !== "tracker.insertRow") return null;
      await new Promise<void>((r) => (fail = r));
      return {
        status: "failed",
        error: { code: "FileProblem", message: REASON },
      };
    });
    const m = mount(file(), { rpc: rpc as never });
    await type("Globex");
    await add();
    await until(() => expect(inserts(rpc as never)).toHaveLength(1));
    // The worker publishes the error before it answers.
    m.push(problem());
    fail();
    expect(await screen.findByText(REASON, { selector: "p" })).toBeTruthy();
    expect(value(await company())).toBe("Globex");
    await type("Globex 2");
    expect(value(await company())).toBe("Globex 2");
    expect(button("Set up again")).toBeNull();
  });

  it.each([
    ["done", { status: "done", result: null }, 1],
    [
      "failed",
      { status: "failed", error: { code: "FileProblem", message: REASON } },
      0,
    ],
  ])(
    "keeps the draft until the file has the job (%s)",
    async (_, answer, drops) => {
      let reply: () => void = () => {};
      const rpc = vi.fn(async (method: string) => {
        if (method !== "tracker.insertRow") return null;
        await new Promise<void>((r) => (reply = r));
        return answer;
      });
      const { services } = mount(file(), { rpc: rpc as never });
      await type("Globex");
      await add();
      await until(() => expect(inserts(rpc as never)).toHaveLength(1));
      // Closing the popup now loses nothing: a change to a file is never queued.
      expect(services.drafts.write).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ company: "Globex" }),
      );
      expect(services.drafts.drop).not.toHaveBeenCalled();
      reply();
      await until(() =>
        expect(button("Add to tracker")?.matches(":disabled")).not.toBe(true),
      );
      await until(() =>
        expect(services.drafts.drop).toHaveBeenCalledTimes(drops),
      );
    },
  );

  it("a file this computer never opened offers set-up, not forced", async () => {
    const { services } = mount(
      file({
        readOnly: true,
        error: { code: "FileNotHere", message: "x" },
      }),
    );
    expect(
      await screen.findByText(
        `Your tracker is the Excel file “${NAME}”. Open it on this computer.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(services.openOptions).toHaveBeenCalledWith(false);
  });

  it("never asks to sign in to Google", async () => {
    mount(file({ error: { code: "AuthExpired", message: "x" } }));
    await company();
    expect(screen.queryByText(/Google/)).toBeNull();
  });

  it("the header has the full name as text with a tooltip", async () => {
    mount(file());
    await company();
    const name = screen.getByText(NAME);
    expect(name.getAttribute("title")).toBe(NAME);
    expect(name.closest("a")).toBeNull();
  });

  it("the duplicate notice points at the board and has no Open sheet", async () => {
    mount(
      file({
        rows: [
          {
            ref: { key: "globex\u0000", rowNumber: 2 },
            company: "Globex",
            title: "",
            status: [],
            extra: {},
          } as never,
        ],
      }),
    );
    await type("Globex");
    const hint =
      "Change the company or title to add a different role. To update this one, find it on the board.";
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(hint);
    expect(button("Open sheet")).toBeNull();
  });

  it("after an add only Add another is left, as the main button", async () => {
    mount(file());
    await type("Globex");
    await add();
    const another = await screen.findByRole("button", { name: "Add another" });
    expect(another.classList.contains("primary")).toBe(true);
    expect(button("Open sheet")).toBeNull();
  });
});
