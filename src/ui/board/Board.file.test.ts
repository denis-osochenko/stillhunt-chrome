// @vitest-environment happy-dom
// The board over a tracker that is a local file (Excel PRD §7, §8).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  card,
  column,
  NOW,
  openAcme,
  panelField,
  row,
  snap,
} from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { fakeFileServices, fakeServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { FileServices } from "@/platform/local-file";
import App from "@/ui/app/App.svelte";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "#board";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  location.hash = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const NAME = "Jobs.xlsx";
const fileSnap = (over: Partial<TrackerSnapshot> = {}) =>
  snap(
    [
      row("Acme", ["Saved"], 2, {
        extra: { Score: "7", Total: "9" },
        formulas: ["Total"],
        typed: ["Score"],
      }),
      row("Globex", ["Applied"], 3),
    ],
    {
      backend: "excel",
      source: { name: NAME, id: "f1" },
      fileStamp: "",
      ...over,
    },
  );
const noAccess = () =>
  fileSnap({
    readOnly: true,
    stale: true,
    error: { code: "AccessNeeded", message: "Access needed." },
  });
const broken = () =>
  fileSnap({
    readOnly: true,
    stale: true,
    error: {
      code: "FileProblem",
      message: `Can't use “${NAME}”: another program is using it.`,
    },
  });

type Handler = (params: unknown) => unknown;

function mount(
  s: TrackerSnapshot,
  handlers: Record<string, Handler> = {},
  files: Partial<FileServices> = {},
) {
  let current = s;
  const listeners = new Set<(s: TrackerSnapshot) => void>();
  const log: string[] = [];
  const rpc = vi.fn(async (method: string, params: unknown) => {
    log.push(method);
    return handlers[method]?.(params) ?? current;
  });
  const fake = fakeFileServices({
    stamp: vi.fn(async () => current.fileStamp ?? ""),
    requestAccess: vi.fn(async () => {
      log.push("requestAccess");
      return true;
    }),
    ...files,
  });
  render(App, {
    services: fakeServices({
      rpc: rpc as never,
      files: fake,
      snapshots: {
        read: async () => current,
        subscribe: (cb) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
    }),
    forceOnboarding: false,
  } as never);
  return {
    log,
    files: fake,
    count: (m: string) => log.filter((x) => x === m).length,
    push(next: TrackerSnapshot) {
      current = next;
      listeners.forEach((l) => l(next));
    },
  };
}

/** Both first loads (the shell's and the board's) are done. */
const loaded = async (m: ReturnType<typeof mount>) => {
  await screen.findByText("Acme");
  await until(() => expect(m.count("tracker.load")).toBe(2));
  await new Promise((r) => setTimeout(r));
};
const notice = (text: string | RegExp) =>
  screen.getByText(text).closest(".notice") as HTMLElement;

const moveAcme = async (label: string) => {
  await fireEvent.click(
    within(card("Acme")).getByRole("button", { name: "Card menu" }),
  );
  await fireEvent.click(screen.getByRole("menuitem", { name: /All statuses/ }));
  await fireEvent.click(
    within(screen.getByRole("menu", { name: "All statuses" })).getByRole(
      "menuitem",
      { name: label },
    ),
  );
};

describe("Board with an Excel tracker", () => {
  it("names the file as plain text and speaks of a file", async () => {
    await loaded(mount(fileSnap()));
    const name = screen.getByTitle(NAME);
    expect(name.textContent).toBe(NAME);
    expect(name.closest("a")).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh" }).dataset.tip).toBe(
      "Reload from file",
    );
  });

  it("the duplicate tooltip says where to edit", async () => {
    await loaded(
      mount({
        ...fileSnap(),
        rows: [row("Acme", ["Saved"], 2), row("Globex", ["Saved"], 3)].map(
          (r) => ({ ...r, ref: { ...r.ref, key: "same" } }),
        ),
      }),
    );
    expect(
      screen.getAllByTitle(
        "Two rows share this company and title. Edit one of them here or in the file.",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("the menu and the panel offer no sheet link, and the notes say file", async () => {
    await loaded(mount(fileSnap({ mainTabId: 1 })));
    await fireEvent.click(
      within(card("Acme")).getByRole("button", { name: "Card menu" }),
    );
    expect(screen.queryByRole("menuitem", { name: /in sheet/ })).toBeNull();
    const panel = await openAcme();
    expect(within(panel).queryByText(/in sheet/)).toBeNull();
    expect(
      within(panel).getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeTruthy();
    expect(within(panel).getByText("Number or date in the file")).toBeTruthy();
  });

  it("Allow asks in the click, then reads again", async () => {
    const m = mount(noAccess(), {
      "tracker.refresh": () => ({ ...fileSnap(), loadedAt: NOW + 1 }),
    });
    await loaded(m);
    const line = notice(
      `Allow access to “${NAME}” to see the latest copy and make changes.`,
    );
    expect(line.getAttribute("role")).toBe("status");
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
    await fireEvent.click(within(line).getByRole("button", { name: "Allow" }));
    expect(m.files.requestAccess).toHaveBeenCalledWith("f1");
    await until(() =>
      expect(m.log.indexOf("tracker.refresh")).toBeGreaterThan(
        m.log.indexOf("requestAccess"),
      ),
    );
  });

  it("adds Chrome's advice while its question is open", async () => {
    await loaded(
      mount(
        noAccess(),
        {},
        { requestAccess: vi.fn(() => new Promise<boolean>(() => {})) },
      ),
    );
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await until(() =>
      expect(screen.getByText(/Chrome won't ask again\./)).toBeTruthy(),
    );
  });

  it("a file problem shows the reason and Set up again starts set-up", async () => {
    await loaded(mount(broken()));
    const line = notice(
      `Can't use “${NAME}”: another program is using it. Showing the copy from 14:05.`,
    );
    expect(screen.queryByText(/view-only/)).toBeNull();
    await fireEvent.click(
      within(line).getByRole("button", { name: "Set up again" }),
    );
    expect(
      await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` }),
    ).toBeTruthy();
  });

  it("a move that meets a file problem puts the card back and does not reload", async () => {
    const m = mount(fileSnap(), {
      "tracker.setStatus": () => ({
        status: "failed",
        error: { code: "FileProblem", message: "Can't save it now." },
      }),
    });
    await loaded(m);
    await moveAcme("Applied");
    expect(await screen.findByText("Can't save it now.")).toBeTruthy();
    expect(within(column("Saved")).getByText("Acme")).toBeTruthy();
    expect(m.count("tracker.load")).toBe(2);
    expect(m.count("tracker.refresh")).toBe(0);
  });

  it.each([
    ["Conflict", "Acme changed in the file. Showing its current status."],
    ["FormulaCell", "This cell holds a formula in the file."],
  ])(
    "a move refused with %s speaks of the file and reloads",
    async (code, text) => {
      const m = mount(fileSnap(), {
        "tracker.setStatus": () => ({
          status: "failed",
          error: { code, message: "about the sheet" },
        }),
      });
      await loaded(m);
      await moveAcme("Applied");
      expect(await screen.findByText(text)).toBeTruthy();
      await until(() => expect(m.count("tracker.load")).toBe(3));
    },
  );

  it("the panel keeps the typed text when access is gone, until it can be saved", async () => {
    const m = mount(fileSnap(), {
      "tracker.updateCells": () => {
        m.push(noAccess());
        return {
          status: "failed",
          error: { code: "AccessNeeded", message: "Access was withdrawn." },
        };
      },
    });
    await loaded(m);
    await openAcme();
    const salary = panelField("Salary");
    await fireEvent.input(salary, { target: { value: "120k" } });
    await fireEvent.blur(salary);
    expect(await screen.findByText("Access was withdrawn.")).toBeTruthy();
    expect(panelField("Salary").value).toBe("120k");
    expect(panelField("Salary").readOnly).toBe(true);
    expect(m.count("tracker.load")).toBe(2);
    // Leaving the field again tries again: the text is saved, or the reason stays.
    await fireEvent.blur(panelField("Salary"));
    await until(() => expect(m.count("tracker.updateCells")).toBe(2));
    expect(panelField("Salary").value).toBe("120k");
    expect(await screen.findByText("Access was withdrawn.")).toBeTruthy();
  });

  it("text typed when the file stops being usable is sent on leaving, and the failure is shown", async () => {
    const m = mount(fileSnap(), {
      "tracker.updateCells": () => ({
        status: "failed",
        error: { code: "FileProblem", message: "The file is open elsewhere." },
      }),
    });
    await loaded(m);
    await openAcme();
    const salary = panelField("Salary");
    await fireEvent.input(salary, { target: { value: "120k" } });
    m.push(broken());
    await until(() => expect(panelField("Salary").readOnly).toBe(true));
    expect(m.count("tracker.updateCells")).toBe(0);
    await fireEvent.blur(panelField("Salary"));
    expect(await screen.findByText("The file is open elsewhere.")).toBeTruthy();
    expect(m.count("tracker.updateCells")).toBe(1);
    expect(panelField("Salary").value).toBe("120k");
  });

  it("the add dialog asks for access first and keeps what was typed when refused", async () => {
    const m = mount(
      fileSnap(),
      {
        "tracker.insertRow": () => ({
          status: "failed",
          error: { code: "AccessNeeded", message: "Access was withdrawn." },
        }),
      },
      {},
    );
    await loaded(m);
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    const company = (await screen.findByLabelText(
      "Company",
    )) as HTMLInputElement;
    await fireEvent.input(company, { target: { value: "Initech" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(await screen.findByText("Access was withdrawn.")).toBeTruthy();
    expect(company.value).toBe("Initech");
    expect(m.log.indexOf("requestAccess")).toBeLessThan(
      m.log.indexOf("tracker.insertRow"),
    );
  });

  it("the add dialog's duplicate notice points at the card, with no sheet button", async () => {
    await loaded(mount(fileSnap()));
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    await fireEvent.input(await screen.findByLabelText("Company"), {
      target: { value: "Globex" },
    });
    expect(
      screen.getByText(
        "Change the company or title to add a different role. To update this one, close this and open its card.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });
});
