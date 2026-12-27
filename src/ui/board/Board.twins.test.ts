// @vitest-environment happy-dom
/** Two rows that share Company and Title, changed from the board (PRD §8.2), over a real Excel backend. */
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { ExcelBackend } from "@/backends/excel/backend";
import { TrackerFile } from "@/backends/excel/file";
import { Workbook } from "@/backends/excel/workbook";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import { workbookBytes } from "@@/test/fakes/excel/workbook";
import {
  mountPanel,
  NOW,
  panelField,
  snap,
  stubWidth,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { EXCEL } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Job = [salary: string, notes: string];
/** A file with the job "Acme, Dev" in a row for each of `jobs`. */
const bytesOf = (...jobs: Job[]) =>
  workbookBytes({
    sheets: [
      {
        title: "Jobs",
        rows: [
          ["Company", "Title", "Status", "Updated on", "Salary", "Notes"],
          ...jobs.map((j) => ["Acme", "Dev", "Saved", "2026-12-03", ...j]),
        ],
      },
    ],
  });
/** The board over two rows of one job, with these notes. */
async function setup(first = "first", second = "second") {
  const file = new FakeFile(await bytesOf(["", first], ["", second]));
  const backend = new ExcelBackend(
    new TrackerFile(fakeHandles({ a: file }), "a"),
    { today: () => "2026-12-18" },
  );
  const read = async (): Promise<TrackerSnapshot> => {
    const { schema, rows } = await backend.load();
    return snap(rows, { ...EXCEL, schema });
  };
  const answer = async (result: Promise<unknown>) => {
    const outcome = await result.then(
      (r) => ({ status: "done", result: r }),
      (error: unknown) => ({ status: "failed", error }),
    );
    // As the service does: the new state is out before the answer is.
    t.push(await read());
    return outcome;
  };
  type P = never;
  const t = mountPanel(await read(), {
    "tracker.load": read,
    "tracker.updateCells": (p: P) => {
      const { ref, changes, expected } = p as Record<string, never>;
      return answer(backend.updateCells(ref as P, changes as P, expected as P));
    },
    "tracker.setStatus": (p: P) => {
      const { ref, label, expected } = p as Record<string, never>;
      return answer(backend.setStatus(ref as P, label as P, expected as P));
    },
    "tracker.undoStatus": (p: P) => {
      const { ref, undo, updatedOn, expected } = p as Record<string, never>;
      return answer(
        backend.undoStatus(ref as P, undo as P, updatedOn as P, expected as P),
      );
    },
  });
  const jobs = async () =>
    (await Workbook.open(file.bytes)).doc.tables.main
      .slice(1)
      .map((r) => [r[1], r[2], r[4], r[5]].join("|"));
  await screen.findAllByText("Acme");
  return { file, jobs };
}
const cards = () =>
  screen.getAllByText("Acme").flatMap((e) => e.closest("article") ?? []);
async function open(i: number) {
  await fireEvent.click(must(must(cards()[i]).querySelector("button")));
  return await screen.findByRole("dialog", { name: "Job details" });
}
async function type(label: string | RegExp, value: string) {
  const field = panelField(label);
  await fireEvent.focus(field);
  await fireEvent.input(field, { target: { value } });
  await fireEvent.blur(field);
}

describe("two rows with the same Company and Title in a file", () => {
  it.each([
    ["different", ["first", "second"]],
    ["the same", ["note", "note"]],
  ] as const)(
    "the second card opens and edits its own row: %s",
    async (_, notes) => {
      const { jobs } = await setup(...notes);
      expect(
        document.querySelectorAll('[title^="Two rows share"]'),
      ).toHaveLength(2);
      const panel = await open(1);
      expect(panelField("Notes").value).toBe(notes[1]);

      // Several edits in a row: the panel stays on the job, and nothing typed is lost.
      await type("Salary", "90k");
      await type("Notes", "mine");
      await until(async () =>
        expect(await jobs()).toEqual([
          `Dev|Saved||${notes[0]}`,
          "Dev|Saved|90k|mine",
        ]),
      );
      await until(() => expect(panelField("Notes").value).toBe("mine"));
      expect(screen.getByRole("dialog", { name: "Job details" })).toBe(panel);
      expect(panel.textContent).not.toContain("no longer");
    },
  );

  it("a new Title for one ends the duplicate", async () => {
    const { jobs } = await setup();
    await open(1);
    await type("Title", "Lead");
    await until(async () =>
      expect(await jobs()).toEqual(["Dev|Saved||first", "Lead|Saved||second"]),
    );
    await until(() =>
      expect(document.querySelector('[title^="Two rows share"]')).toBeNull(),
    );
    expect(panelField("Notes").value).toBe("second");
  });

  it("a move, an edit after it and Undo stay with the job", async () => {
    const { jobs } = await setup();
    await open(1);
    await fireEvent.click(must(screen.getAllByLabelText("Card menu")[1]));
    await fireEvent.click(
      screen.getByRole("menuitem", { name: /^All statuses/ }),
    );
    await fireEvent.click(
      await screen.findByRole("menuitem", { name: /^Applied/ }),
    );
    await until(async () =>
      expect((await jobs()).sort()).toEqual([
        "Dev|Applied||second",
        "Dev|Saved||first",
      ]),
    );
    await until(() => expect(panelField("Notes").value).toBe("second"));
    await type("Salary", "90k");
    await until(async () =>
      expect(await jobs()).toContain("Dev|Applied|90k|second"),
    );
    await fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await until(async () =>
      expect((await jobs()).sort()).toEqual([
        "Dev|Saved|90k|second",
        "Dev|Saved||first",
      ]),
    );
    expect(panelField("Notes").value).toBe("second");
  });

  it("a row changed in the file is not guessed at: the edit is refused, stays, and is saved on the next try", async () => {
    const { file, jobs } = await setup();
    const panel = await open(1);
    file.bytes = await bytesOf(["", "first"], ["70k", "second"]);
    await type("Notes", "mine");
    await until(() =>
      expect(panel.textContent).toContain(
        "This job was changed in the file. Try again.",
      ),
    );
    expect(await jobs()).toEqual(["Dev|Saved||first", "Dev|Saved|70k|second"]);
    expect(panelField("Notes").value).toBe("mine");
    expect(panelField("Salary").value).toBe("70k");
    await type("Notes", "mine");
    await until(async () =>
      expect(await jobs()).toEqual(["Dev|Saved||first", "Dev|Saved|70k|mine"]),
    );
  });
});
