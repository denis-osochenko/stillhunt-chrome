/** A status that is added with a job, in a Google Sheet (any-status HLD §3.2, §3.3). */
import { describe, expect, it } from "vitest";
import { normTable } from "@@/test/contracts/backend/harness";
import { runNewStatusContract } from "@@/test/contracts/backend/new-status";
import type { FakeSheetsApi } from "@@/test/fakes/sheets/api";
import {
  CATEGORY_RULE,
  clientFor,
  rejection,
  seedTables,
  setup,
  sheetsContract,
  TODAY,
} from "@@/test/helpers/sheets-backend";
import { categoriesNamesTable } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import type { TrackerTables } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import { SheetsBackend } from "./backend";

runNewStatusContract("google-sheets", sheetsContract);

const NEW = "Phone screen";
const SEEDED = normTable(statusesTable(SEED_LABELS));
const globex = { key: rowKey("Globex", "Designer"), rowNumber: 2 };
const UMBRELLA = { company: "Umbrella", title: "Researcher", status: NEW };
/** `seedTables` with the Categories tab, without which a new status gets no category. */
const tracker = (): TrackerTables => ({
  ...seedTables(),
  categories: categoriesNamesTable(),
});

type Sent = Record<string, Record<string, unknown>>;

/** The requests of each batchUpdate so far. */
const batches = (api: FakeSheetsApi): Sent[][] =>
  api.calls
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: Sent[] }).requests);

const ofKind = (requests: Sent[], kind: string): Array<Sent[string]> =>
  requests.flatMap((r) => (r[kind] ? [r[kind]] : []));

/** The sheet ids that updateCells requests write to. */
const written = (requests: Sent[]): unknown[] =>
  ofKind(requests, "updateCells").map(
    (u) => (u.start as { sheetId: number }).sheetId,
  );

const statuses = (api: FakeSheetsApi): string[][] =>
  normTable(api.tables().statuses);

const writes = [
  {
    name: "a move",
    run: (b: SheetsBackend) =>
      b.setStatus(globex, NEW, ["Saved"], "In progress"),
  },
  {
    name: "a new job",
    run: (b: SheetsBackend) => b.insertRow(UMBRELLA, "In progress"),
  },
  {
    name: "Add label",
    run: (b: SheetsBackend) =>
      b.addLabels([{ label: NEW, category: "In progress" }]),
  },
];

describe.each(writes)("$name with a new status", ({ run }) => {
  it("sends one batchUpdate that appends the status and writes no Statuses cell", async () => {
    const { api, backend } = setup(tracker());
    await run(backend);
    const sent = batches(api);
    expect(sent).toHaveLength(1);
    expect(ofKind(sent[0] ?? [], "appendCells")).toEqual([
      expect.objectContaining({
        sheetId: api.sheetId("Statuses"),
        fields: "userEnteredValue",
      }),
    ]);
    expect(written(sent[0] ?? [])).not.toContain(api.sheetId("Statuses"));
    expect(statuses(api)).toEqual([...SEEDED, [NEW, "In progress"]]);
  });

  /** Runs the write while another person changes the Statuses tab between the read and the save. */
  const runWhile = async (
    tables: TrackerTables,
    theirs: Array<Array<string | null>>,
  ) => {
    const { api } = setup(tables);
    const { client } = clientFor(async (input, init) => {
      if (String(input).endsWith(":batchUpdate"))
        api.tab("Statuses").setValues(theirs);
      return api.fetch(input, init);
    });
    await run(
      new SheetsBackend(client, api.spreadsheetId, {
        today: () => TODAY,
        formatOnLoad: false,
      }),
    );
    return statuses(api);
  };

  it("keeps a status that another person added between the read and the save", async () => {
    const theirs = ["Theirs", "Closed"];
    expect(
      await runWhile(tracker(), [...statusesTable(SEED_LABELS), theirs]),
    ).toEqual([...SEEDED, theirs, [NEW, "In progress"]]);
  });

  it("keeps what another person typed into a blank Statuses tab meanwhile", async () => {
    expect(
      await runWhile({ ...tracker(), statuses: [] }, [["Theirs", "Closed"]]),
    ).toEqual([["Theirs", "Closed"], ...SEEDED, [NEW, "In progress"]]);
  });

  it("writes the list from row 1 when the tab holds nothing but spaces", async () => {
    const { api, backend } = setup({ ...tracker(), statuses: [[" "]] });
    await run(backend);
    expect(statuses(api)).toEqual([...SEEDED, [NEW, "In progress"]]);
  });

  it("grows a full Statuses tab", async () => {
    const { api, backend } = setup(tracker());
    api.tab("Statuses").setGrid(SEEDED.length, 2);
    await run(backend);
    expect(statuses(api)).toEqual([...SEEDED, [NEW, "In progress"]]);
  });

  it("adds a missing Statuses tab with the seed list and the status, in the same batch", async () => {
    const tables = tracker();
    delete tables.statuses;
    const { api, backend } = setup(tables);
    await run(backend);
    expect(batches(api)).toHaveLength(1);
    expect(statuses(api)).toEqual([...SEEDED, [NEW, "In progress"]]);
    expect(api.validationAt("Statuses", 1)).toEqual(CATEGORY_RULE);
    // The next write knows the tab: it does not try to add it again, which Google would refuse.
    await backend.addLabels([{ label: "Trial day", category: "Offer" }]);
    expect(batches(api)).toHaveLength(2);
    expect(statuses(api).at(-1)).toEqual(["Trial day", "Offer"]);
  });

  it("fills a blank Statuses tab with the seed list and the status", async () => {
    const { api, backend } = setup({ ...tracker(), statuses: [] });
    await run(backend);
    expect(batches(api)).toHaveLength(1);
    expect(statuses(api)).toEqual([...SEEDED, [NEW, "In progress"]]);
  });

  it("is retried once when the Statuses tab has a new id", async () => {
    const { api, backend } = setup(tracker());
    await backend.load();
    api.recreateSheet("Statuses");
    await run(backend);
    expect(batches(api)).toHaveLength(2);
    expect(statuses(api)).toEqual([...SEEDED, [NEW, "In progress"]]);
  });

  it("saves neither part when the batchUpdate fails", async () => {
    const { api, backend } = setup(tracker());
    const before = api.tables();
    api.failOn(":batchUpdate", 403);
    expect((await rejection(run(backend))).code).toBe("Forbidden");
    expect(api.tables()).toEqual(before);
  });
});

describe("after a move with a new status", () => {
  it("writes the status back out in one batchUpdate on Undo", async () => {
    const { api, backend } = setup(tracker());
    const res = await backend.setStatus(globex, NEW, ["Saved"], "In progress");
    await backend.undoStatus(
      res.ref,
      res.transition.undo,
      TODAY,
      [NEW],
      res.added,
    );
    const sent = batches(api);
    expect(sent).toHaveLength(2);
    expect(written(sent[1] ?? [])).toContain(api.sheetId("Statuses"));
    expect(statuses(api)).toEqual(SEEDED);
  });

  it("the next load writes colour rules that name the status", async () => {
    const { api, backend } = setup(seedTables(), {}, {});
    await backend.load();
    const named = (): boolean =>
      api
        .rules()
        .some((r) => r.formula.toLowerCase().includes(NEW.toLowerCase()));
    expect(named()).toBe(false);
    const res = await backend.setStatus(globex, NEW, ["Saved"], "In progress");
    expect(res.added).toBeDefined();
    // any-status HLD §2: the move itself only saves; the colours follow with the reload.
    expect(named()).toBe(false);
    await backend.load();
    expect(named()).toBe(true);
  });
});
