import {
  beforeAll,
  describe,
  expect,
  it,
  vi,
  type MockedFunction,
} from "vitest";
import type { TrackerErrorInfo } from "@/errors";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import type { TrackerRow, TrackerSchema } from "@/tracker/types";
import { buildBoard, cardPlace } from "./index";
import type * as search from "./search";
import type { BoardView } from "./types";

vi.mock("./search", async (orig) => {
  const real = await orig<typeof import("./search")>();
  return { ...real, searchText: vi.fn(real.searchText) };
});

const TODAY = "2026-12-18";

/** The seeded tracker: SEED_CATEGORIES, SEED_LABELS and SEED_SETTINGS (default board columns). */
const seed: TrackerSchema = {
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: { ...SEED_SETTINGS },
};

function row(
  company: string,
  status: string[],
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return {
    ref: { key: rowKey(company, ""), rowNumber: 2 },
    company,
    title: "",
    status,
    updatedOn: "2026-12-17",
    extra: {},
    ...over,
  };
}

function snap(
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: null,
    schema: seed,
    rows,
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

const view = (over: Partial<BoardView> = {}): BoardView => ({
  query: "",
  date: { kind: "any" },
  statuses: [],
  lastExpanded: false,
  ...over,
});

const rows = () => [
  row("Acme", ["Saved"]),
  row("Globex", ["Applied"], { updatedOn: "2026-11-01" }),
  row("Initech", ["Tech interview"], { updatedOn: "2026-12-10" }),
  row("Umbrella", ["Rejected"], { updatedOn: "2026-01-01" }),
  row("Hooli", []),
  row("Wayne", ["Offer"], { updatedOn: "2026-01-01" }),
  row("Oscorp", ["Applied"], { updatedOn: "2026-11-20" }),
];

type B = ReturnType<typeof buildBoard>;
const ids = (b: B) => b.columns.map((c) => c.id);
const names = (b: B, id: string) =>
  b.columns.find((c) => c.id === id)?.cards.map((c) => c.company);
const all = (b: B) => b.columns.flatMap((c) => c.cards.map((x) => x.company));
const range90 = {
  kind: "range",
  field: "updated",
  preset: "last90",
} as const;

describe("buildBoard on the seeded tracker", () => {
  it("builds the PRD §5.3 columns with counts", () => {
    const b = buildBoard(snap(rows()), view(), TODAY);
    expect(ids(b)).toEqual([
      "",
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
    expect(b.columns.map((c) => c.last)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(b.columns.map((c) => c.total)).toEqual([1, 1, 2, 1, 1, 1]);
    expect(b.total).toBe(7);
    expect(b.visible).toBe(7);
    const none = b.columns[0];
    expect(none?.dropTarget).toBe(false);
    expect(none?.labels).toEqual([]);
    expect(b.columns[3]?.labels).toEqual([
      "Recruiter screen",
      "HR screening",
      "Tech interview",
      "Take-home",
      "Final interview",
      "References",
    ]);
    expect(names(b, "")).toEqual(["Hooli"]);
  });

  it("omits No status when empty", () => {
    const b = buildBoard(
      snap(rows().filter((r) => r.company !== "Hooli")),
      view(),
      TODAY,
    );
    expect(ids(b)).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
  });

  it("returns an empty board without a schema", () => {
    const b = buildBoard(snap([], { schema: null }), view(), TODAY);
    expect(b).toEqual({ columns: [], visible: 0, total: 0 });
  });

  it("combines search and date filters", () => {
    const q = buildBoard(snap(rows()), view({ query: "o" }), TODAY);
    expect(all(q).sort()).toEqual(["Globex", "Hooli", "Oscorp", "Wayne"]);
    const b = buildBoard(
      snap(rows()),
      view({ query: "o", date: range90 }),
      TODAY,
    );
    expect(all(b).sort()).toEqual(["Globex", "Hooli", "Oscorp"]);
    expect(b.visible).toBe(3);
    expect(b.total).toBe(7);
    expect(b.columns.find((c) => c.id === "Applied")?.total).toBe(2);
    const c = buildBoard(
      snap(rows()),
      view({ query: "acme", date: range90 }),
      TODAY,
    );
    expect(all(c)).toEqual(["Acme"]);
  });

  it("filters by added date", () => {
    const b = buildBoard(
      snap([
        row("A", ["Saved"], { addedOn: "2026-12-18" }),
        row("B", ["Saved"], { addedOn: "2026-01-01" }),
      ]),
      view({ date: { kind: "range", field: "added", preset: "today" } }),
      TODAY,
    );
    expect(names(b, "Saved")).toEqual(["A"]);
  });

  it("applies no date filter for an incomplete custom range", () => {
    const b = buildBoard(
      snap(rows()),
      view({
        date: {
          kind: "range",
          field: "updated",
          preset: "custom",
          from: "2026-12-01",
        },
      }),
      TODAY,
    );
    expect(b.visible).toBe(7);
  });

  it("excludes a row without the filtered date", () => {
    const b = buildBoard(
      snap([
        row("Dated", ["Saved"], { addedOn: "2026-12-17" }),
        row("Undated", ["Saved"]),
      ]),
      view({ date: { kind: "range", field: "added", preset: "last7" } }),
      TODAY,
    );
    expect(all(b)).toEqual(["Dated"]);
    expect(b.total).toBe(2);
  });

  it("filters a waiting move by its new label", () => {
    const p: PendingWrite = {
      id: "1",
      type: "setStatus",
      key: rowKey("Acme", ""),
      label: "Accepted",
      attempts: 2,
    };
    const b = buildBoard(
      snap(rows(), { pending: [p] }),
      view({ query: "accepted" }),
      TODAY,
    );
    expect(names(b, "Offer")).toEqual(["Acme"]);
    expect(b.visible).toBe(1);
    expect(b.columns.find((c) => c.id === "Offer")?.cards[0]?.pending).toBe(
      "waiting",
    );
    expect(
      buildBoard(
        snap(rows(), { pending: [p] }),
        view({ query: "saved" }),
        TODAY,
      ).visible,
    ).toBe(0);
  });

  it("applies in-flight entries after snapshot pending", () => {
    const p: PendingWrite = {
      id: "2",
      type: "setStatus",
      key: rowKey("Acme", ""),
      label: "Applied",
      attempts: 0,
    };
    const b = buildBoard(snap(rows()), view(), TODAY, [p]);
    expect(names(b, "Applied")).toContain("Acme");
    expect(b.columns.find((c) => c.id === "Applied")?.cards[0]?.pending).toBe(
      "saving",
    );
  });

  it("a load error alone does not turn saving into waiting; a held entry is waiting", () => {
    const p: PendingWrite = {
      id: "3",
      type: "setStatus",
      key: rowKey("Acme", ""),
      label: "Applied",
      attempts: 0,
    };
    const err: TrackerErrorInfo = { code: "Offline", message: "No network" };
    const mark = (s: TrackerSnapshot) =>
      buildBoard(s, view(), TODAY).columns.find((c) => c.id === "Applied")
        ?.cards[0]?.pending;
    expect(mark(snap(rows(), { pending: [p], error: err }))).toBe("saving");
    expect(mark(snap(rows(), { pending: [{ ...p, held: true }] }))).toBe(
      "waiting",
    );
  });

  it("stale filter keeps stale cards, hides the last column's", () => {
    const b = buildBoard(
      snap(rows()),
      view({ date: { kind: "stale" } }),
      TODAY,
    );
    expect(names(b, "Applied")).toEqual(["Globex", "Oscorp"]);
    expect(names(b, "Offer")).toEqual(["Wayne"]);
    expect(names(b, "Closed")).toEqual([]);
    expect(names(b, "Saved")).toEqual([]);
    expect(b.visible).toBe(3);
    expect(b.total).toBe(7);
  });

  it("uses the staleDays setting", () => {
    const s2 = { ...seed, settings: { ...SEED_SETTINGS, staleDays: "7" } };
    const b = buildBoard(
      snap(rows(), { schema: s2 }),
      view({ date: { kind: "stale" } }),
      TODAY,
    );
    expect(names(b, "In progress")).toEqual(["Initech"]);
  });
});

describe("work per job (board HLD §7 Responsiveness)", () => {
  it("looks a status up once, however many jobs have it", () => {
    const reads = (jobs: number) => {
      let n = 0;
      const schema = {
        ...seed,
        get labels() {
          n++;
          return seed.labels;
        },
      };
      const many = Array.from({ length: jobs }, (_, i) =>
        row(`Co ${i}`, ["Applied"]),
      );
      const b = buildBoard(snap(many, { schema }), view(), TODAY);
      expect(b.visible).toBe(jobs);
      return n;
    };
    expect(reads(50)).toBe(reads(1));
  });
});

describe("search text memo", () => {
  let spy: MockedFunction<typeof search.searchText>;
  let build: typeof buildBoard;

  // isolate: false shares the module cache: another file may have cached ./index
  // bound to the real ./search, so load both fresh after the mock is registered.
  beforeAll(async () => {
    vi.resetModules();
    spy = vi.mocked((await import("./search")).searchText);
    build = (await import("./index")).buildBoard;
  });

  it("is not built while nothing is searched", () => {
    spy.mockClear();
    expect(build(snap(rows()), view({ query: "  " }), TODAY).visible).toBe(7);
    expect(spy).not.toHaveBeenCalled();
  });

  it("recomputes only for rows a pending write touches", () => {
    const s = snap(rows());
    spy.mockClear();
    build(s, view({ query: "zzz" }), TODAY);
    expect(spy).toHaveBeenCalledTimes(7);
    spy.mockClear();
    expect(build(s, view({ query: "zzz" }), TODAY).visible).toBe(0);
    expect(spy).toHaveBeenCalledTimes(0);
    const p: PendingWrite = {
      id: "3",
      type: "updateCells",
      key: rowKey("Acme", ""),
      changes: { Notes: "zzz" },
      attempts: 0,
    };
    const b = build({ ...s, pending: [p] }, view({ query: "zzz" }), TODAY);
    expect(all(b)).toEqual(["Acme"]);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("buildBoard status filter", () => {
  const names = (b: ReturnType<typeof buildBoard>) =>
    b.columns.flatMap((c) => c.cards.map((x) => x.company)).sort();

  it("keeps rows whose label is selected, case-insensitively", () => {
    const b = buildBoard(
      snap(rows()),
      view({ statuses: ["applied", "Saved"] }),
      TODAY,
    );
    expect(names(b)).toEqual(["Acme", "Globex", "Oscorp"]);
    expect(b.visible).toBe(3);
    expect(b.total).toBe(7);
  });

  it('"" selects the rows without status', () => {
    const b = buildBoard(snap(rows()), view({ statuses: [""] }), TODAY);
    expect(names(b)).toEqual(["Hooli"]);
  });

  it("ANDs with search and date", () => {
    const b = buildBoard(
      snap(rows()),
      view({
        statuses: ["Applied"],
        query: "o",
        date: { kind: "range", field: "updated", preset: "last30" },
      }),
      TODAY,
    );
    expect(names(b)).toEqual(["Oscorp"]);
  });

  it("a selected label that no row has shows nothing", () => {
    const b = buildBoard(snap(rows()), view({ statuses: ["Gone"] }), TODAY);
    expect(b.visible).toBe(0);
  });
});

describe("duplicate rows", () => {
  const twin = (n: number, status: string[] = ["Saved"]) =>
    row("Acme", status, {
      title: "Engineer",
      ref: { key: rowKey("Acme", "Engineer"), rowNumber: n },
    });

  it("two rows with one key get distinct ids and the duplicate mark", () => {
    const b = buildBoard(
      snap([twin(2), twin(5), row("Globex", ["Saved"])]),
      view(),
      TODAY,
    );
    const cards = b.columns.find((c) => c.id === "Saved")?.cards ?? [];
    const key = rowKey("Acme", "Engineer");
    expect(cards.map((c) => c.id)).toEqual([
      `${key}#2`,
      `${key}#5`,
      cards[2]?.key,
    ]);
    expect(cards.map((c) => c.duplicate)).toEqual([true, true, false]);
    expect(cards.map((c) => c.key)).toEqual([key, key, cards[2]?.key]);
    expect(cards[2]?.id).toBe(cards[2]?.key);
  });

  it("marks a row that is hidden by search as a twin of a visible one", () => {
    const b = buildBoard(
      snap(
        [twin(2), twin(5, ["Saved"])].map((r, i) =>
          i ? { ...r, notes: "x" } : r,
        ),
      ),
      view({ query: "x" }),
      TODAY,
    );
    const cards = b.columns.flatMap((c) => c.cards);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.duplicate).toBe(true);
  });
});

describe("cardPlace", () => {
  const key = rowKey("Acme", "Engineer");
  const acme = (n: number, status: string[]) =>
    row("Acme", status, {
      title: "Engineer",
      ref: { key, rowNumber: n },
    });

  it("cardPlace finds a row the search hides, with its pending mark", () => {
    const s = snap([row("Globex", ["Applied"]), acme(3, ["Saved"])]);
    const pending: PendingWrite[] = [
      {
        id: "w1",
        type: "setStatus",
        key,
        label: "Applied",
        attempts: 0,
      },
    ];
    const hidden = view({ query: "globex" });
    expect(
      buildBoard(s, hidden, TODAY).columns.flatMap((c) =>
        c.cards.map((x) => x.key),
      ),
    ).not.toContain(key);
    expect(cardPlace(s, key, TODAY)).toEqual({
      column: "Saved",
      pending: null,
    });
    expect(cardPlace(s, key, TODAY, pending)).toEqual({
      column: "Applied",
      pending: "saving",
    });
  });

  it("takes the first row with the key; null when none", () => {
    const s = snap([acme(2, ["Offer"]), acme(5, ["Saved"])]);
    expect(cardPlace(s, key, TODAY)?.column).toBe("Offer");
    expect(cardPlace(s, "nope", TODAY)).toBeNull();
    expect(cardPlace({ ...s, schema: null }, key, TODAY)).toBeNull();
  });

  it("names the No status column", () => {
    expect(cardPlace(snap([acme(2, [])]), key, TODAY)?.column).toBe(
      "No status",
    );
  });
});

describe("buildBoard with a card being named", () => {
  const rows = [
    row("Acme", ["Offer"]),
    row("Globex", ["Applied"], { updatedOn: "2026-11-01" }),
    row("Nameless", []),
  ];
  const naming = (company: string, column = "Offer") => ({
    key: rowKey(company, ""),
    column,
  });
  const cards = (b: ReturnType<typeof buildBoard>, id: string) =>
    b.columns.find((c) => c.id === id)?.cards ?? [];

  it("puts it on top of the column, and counts it there only", () => {
    const b = buildBoard(snap(rows), view(), TODAY, [], naming("Globex"));
    expect(cards(b, "Offer").map((c) => [c.company, c.naming])).toEqual([
      ["Globex", true],
      ["Acme", false],
    ]);
    expect(cards(b, "Applied")).toEqual([]);
    expect(b.columns.find((c) => c.id === "Applied")?.total).toBe(0);
    expect(b.columns.find((c) => c.id === "Offer")?.total).toBe(2);
    expect([b.visible, b.total]).toEqual([3, 3]);
  });

  it("shows it whatever the filters are", () => {
    const b = buildBoard(
      snap(rows),
      view({
        query: "zzz",
        statuses: ["Saved"],
        date: { kind: "range", field: "updated", preset: "today" },
      }),
      TODAY,
      [],
      naming("Globex"),
    );
    expect(cards(b, "Offer").map((c) => c.company)).toEqual(["Globex"]);
    expect(b.visible).toBe(1);
  });

  it("takes only the first row with the key", () => {
    const twice = [
      row("Globex", ["Applied"]),
      row("Globex", ["Saved"], {
        ref: { key: rowKey("Globex", ""), rowNumber: 3 },
      }),
    ];
    const b = buildBoard(snap(twice), view(), TODAY, [], naming("Globex"));
    expect(cards(b, "Offer")).toHaveLength(1);
    expect(cards(b, "Saved")).toMatchObject([{ naming: false }]);
  });

  it("a job without a status leaves the No status column", () => {
    const b = buildBoard(snap(rows), view(), TODAY, [], naming("Nameless"));
    expect(b.columns[0]?.id).not.toBe("");
    expect(cards(b, "Offer")[0]?.company).toBe("Nameless");
  });

  it.each([null, naming("Nobody"), naming("Globex", "Nowhere")])(
    "changes nothing for %j",
    (at) => {
      expect(buildBoard(snap(rows), view(), TODAY, [], at)).toEqual(
        buildBoard(snap(rows), view(), TODAY),
      );
    },
  );
});
