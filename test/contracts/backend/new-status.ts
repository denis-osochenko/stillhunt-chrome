/**
 * Backend contract of a status that is added with a job and taken back by Undo
 * (any-status HLD §3.1, §3.3). Run on its own, beside `runBackendContract`.
 */
import { describe, expect, it } from "vitest";
import { SEED_LABELS } from "@/tracker/labels";
import type { TrackerTables } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import type { LabelDef } from "@/tracker/types";
import {
  baseTables,
  cellAt,
  type ContractCtx,
  type ContractFactory,
  type ContractHarness,
  createCtx,
  historyTables,
  mainWithDates,
  NEW_ROW,
  normTable,
  ref,
  stored,
} from "./harness";

const NEW = "Phone screen";
const ADDED: LabelDef = { label: NEW, category: "In progress" };
const SEEDED = normTable(statusesTable(SEED_LABELS));

const globex = ref("Globex", "Designer", 2);
const acme = ref("Acme", "Engineer", 3);

const statuses = async (h: ContractHarness): Promise<string[][]> =>
  normTable((await h.read()).statuses);

async function job(
  h: ContractHarness,
  company: string,
): Promise<string[] | undefined> {
  return (await h.backend.load()).rows.find((r) => r.company === company)
    ?.status;
}

/** Moves Globex, which is "Saved", to `label`. */
const move = (h: ContractHarness, label: string, newUnder?: string) =>
  h.backend.setStatus(globex, label, ["Saved"], newUnder);

/** The Undo of that move. */
const undo = (h: ContractHarness, label: string, added?: LabelDef) =>
  h.backend.undoStatus(
    globex,
    { kind: "restore", previousCell: "Saved" },
    "2026-03-02",
    [label],
    added,
  );

/** A tracker in which Globex was just moved to "Phone screen", with `rows` below the seed list. */
function moved(
  rows: string[][],
  edit: (main: TrackerTables["main"]) => void = () => undefined,
): TrackerTables {
  const tables = baseTables();
  const globexRow = tables.main[1];
  if (globexRow) globexRow[2] = NEW;
  edit(tables.main);
  tables.statuses = [...statusesTable(SEED_LABELS), ...rows];
  return tables;
}

function saveGroups({ setup, expectRefused }: ContractCtx): void {
  describe("a move or a new job with a new status", () => {
    it("saves the job and the status together, in the sorted place of its category", async () => {
      const h = await setup();
      const res = await move(h, "  Phone   screen ", "closed");
      expect(res.added).toEqual({ label: NEW, category: "Closed" });
      expect(res.transition.newCell).toBe(NEW);
      // Below Acme (Applied) and Initech (In progress).
      expect(res.ref).toEqual(ref("Globex", "Designer", 4));
      expect(cellAt(await h.read(), 4, "Status")).toBe(NEW);
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "Closed"]]);
    });

    it("writes an added job's status as the list spells it", async () => {
      const h = await setup();
      await h.backend.insertRow({ ...NEW_ROW, status: " oFFer " }, "Closed");
      expect(await job(h, NEW_ROW.company)).toEqual(["Offer"]);
      expect(await statuses(h)).toEqual(SEEDED);
    });

    it("leaves out characters nobody can see, in the job and in the list", async () => {
      const h = await setup();
      const res = await move(h, "Phone \u0002scr\u0000een", "Closed");
      expect(res.added).toEqual({ label: NEW, category: "Closed" });
      expect(await job(h, "Globex")).toEqual([NEW]);
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "Closed"]]);
    });

    it("insertRow saves the job and the status together", async () => {
      const h = await setup();
      const r = await h.backend.insertRow(
        { ...NEW_ROW, status: " Phone  screen" },
        "Closed",
      );
      expect(r).toEqual(ref("Umbrella", "Researcher", 5));
      expect(cellAt(await h.read(), 5, "Status")).toBe(NEW);
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "Closed"]]);
    });

    it.each([
      ["a Conflict", "Conflict"],
      ["a missing row", "RowNotFound"],
      ["a name with a comma", "SchemaInvalid"],
    ] as const)("writes nothing after %s", async (_, code) => {
      const h = await setup();
      await expectRefused(
        h,
        () =>
          h.backend.setStatus(
            code === "RowNotFound" ? ref("Nope", "None", 2) : globex,
            code === "SchemaInvalid" ? "A, B" : NEW,
            [code === "Conflict" ? "Applied" : "Saved"],
            "In progress",
          ),
        code,
      );
    });

    it.each([
      ["a Duplicate", { ...NEW_ROW, company: "Acme", title: "Engineer" }, NEW],
      ["a name with a comma", NEW_ROW, "A, B"],
    ])("insertRow writes nothing after %s", async (_, fields, status) => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.insertRow({ ...fields, status }, "In progress"),
        status === NEW ? "Duplicate" : "SchemaInvalid",
      );
    });

    it("takes the list's row when the status is listed by then", async () => {
      const tables = baseTables();
      tables.statuses = [
        ...statusesTable(SEED_LABELS),
        ["Phone Screen", "Closed"],
      ];
      const h = await setup(tables);
      const res = await move(h, "phone   screen", "In progress");
      expect(res).not.toHaveProperty("added");
      expect(res.transition.newCell).toBe("Phone Screen");
      expect(cellAt(await h.read(), res.ref.rowNumber, "Status")).toBe(
        "Phone Screen",
      );
      expect(await statuses(h)).toEqual([
        ...SEEDED,
        ["Phone Screen", "Closed"],
      ]);
    });

    it("adds the row with an empty category when the category is gone", async () => {
      const h = await setup();
      const res = await move(h, NEW, "Interviews");
      expect(res.added).toEqual({ label: NEW, category: "" });
      expect(await statuses(h)).toEqual([...SEEDED, [NEW]]);
    });

    it("adds one row for two jobs with the same new status", async () => {
      const h = await setup();
      const first = await move(h, NEW, "Closed");
      const second = await h.backend.setStatus(
        acme,
        NEW,
        ["Applied"],
        "Closed",
      );
      expect(first.added).toBeDefined();
      expect(second).not.toHaveProperty("added");
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "Closed"]]);
    });

    it("lets the second job add the status when the first one is refused", async () => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.setStatus(globex, NEW, ["Offer"], "Closed"),
        "Conflict",
      );
      const second = await h.backend.setStatus(
        acme,
        NEW,
        ["Applied"],
        "Closed",
      );
      expect(second.added).toEqual({ label: NEW, category: "Closed" });
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "Closed"]]);
    });

    it("sets an unlisted status without adding it when no category is given", async () => {
      const h = await setup();
      const res = await move(h, NEW);
      expect(res).not.toHaveProperty("added");
      expect(await job(h, "Globex")).toEqual([NEW]);
      expect(await statuses(h)).toEqual(SEEDED);
    });

    it("appends to the chain in history mode", async () => {
      const h = await setup(historyTables());
      const res = await h.backend.setStatus(
        acme,
        NEW,
        ["Applied"],
        "In progress",
      );
      expect(res.added).toEqual(ADDED);
      expect(await job(h, "Acme")).toEqual(["Applied", NEW]);
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "In progress"]]);
    });

    it("appends the new status to the seed list when the list is blank", async () => {
      const h = await setup({ ...baseTables(), statuses: [] });
      const res = await move(h, NEW, "In progress");
      expect(res.added).toEqual(ADDED);
      expect(await statuses(h)).toEqual([...SEEDED, [NEW, "In progress"]]);
    });

    it("adds nothing for a seed status when the list is blank", async () => {
      const h = await setup({ ...baseTables(), statuses: [] });
      const res = await move(h, "offer", "Offer");
      expect(res).not.toHaveProperty("added");
      expect(res.transition.newCell).toBe("Offer");
    });

    it.each(["=1+1", "007", "2026-01-05", "TRUE", "Größe", 'He said "hi"'])(
      "keeps the name %s as it is, for a move and for a new job",
      async (name) => {
        const h = await setup();
        await move(h, name, "Closed");
        await h.backend.insertRow({ ...NEW_ROW, status: name }, "Closed");
        const { schema } = await h.backend.load();
        expect(schema.labels.at(-1)).toEqual({
          label: name,
          category: "Closed",
        });
        expect(await job(h, "Globex")).toEqual([name]);
        expect(await job(h, "Umbrella")).toEqual([name]);
      },
    );
  });
}

function undoGroups({ setup }: ContractCtx): void {
  describe("undoStatus with the status the move added", () => {
    it("puts the job back and takes the status out", async () => {
      const h = await setup();
      const before = await stored(h);
      const main = mainWithDates(await h.read());
      const res = await move(h, NEW, "Closed");
      const back = await h.backend.undoStatus(
        res.ref,
        res.transition.undo,
        "2026-03-02",
        [NEW],
        res.added,
      );
      expect(back).toEqual(globex);
      expect((await stored(h)).statuses).toEqual(before.statuses);
      expect(mainWithDates(await h.read())).toEqual(main);
    });

    it("leaves no gap when the status is added again", async () => {
      const h = await setup();
      const res = await move(h, NEW, "Closed");
      await h.backend.undoStatus(
        res.ref,
        res.transition.undo,
        "2026-03-02",
        [NEW],
        res.added,
      );
      await move(h, "Phone call", "Closed");
      expect(await statuses(h)).toEqual([...SEEDED, ["Phone call", "Closed"]]);
    });

    const row = [NEW, "In progress"];
    it.each<[string, TrackerTables]>([
      ["another status is below it", moved([row, ["Call", "Closed"]])],
      ["its category changed", moved([[NEW, "Closed"]])],
      ["its name changed", moved([["Phone interview", "In progress"]])],
      ["a third column holds a note", moved([[...row, "ask Ann"]])],
      [
        "another job is on it",
        moved([row], (main) => {
          const other = main[2];
          if (other) other[2] = "phone  screen";
        }),
      ],
      [
        "it stands earlier in another job's history",
        moved([row], (main) => {
          const other = main[2];
          if (other) other[2] = `${NEW}, Offer`;
        }),
      ],
    ])("keeps the status when %s", async (_, tables) => {
      const h = await setup(tables);
      const before = await statuses(h);
      await undo(h, NEW, ADDED);
      expect(await statuses(h)).toEqual(before);
      const { rows } = await h.backend.load();
      const back = rows.find((r) => r.company === "Globex");
      expect(back?.status).toEqual(["Saved"]);
      expect(back?.updatedOn).toBe("2026-03-02");
    });

    it("keeps the status without `added`", async () => {
      const h = await setup(moved([row]));
      await undo(h, NEW);
      expect(await statuses(h)).toEqual([...SEEDED, row]);
    });

    it("writes neither part after a Conflict", async () => {
      const h = await setup(moved([row]));
      const before = await stored(h);
      await expect(undo(h, "Offer", ADDED)).rejects.toMatchObject({
        code: "Conflict",
      });
      expect(await stored(h)).toEqual(before);
    });
  });
}

export function runNewStatusContract(
  name: string,
  make: ContractFactory,
): void {
  const ctx = createCtx(make);
  describe(`backend contract, new status: ${name}`, () => {
    saveGroups(ctx);
    undoGroups(ctx);
  });
}
