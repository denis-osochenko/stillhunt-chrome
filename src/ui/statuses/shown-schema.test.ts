import { describe, expect, it } from "vitest";
import type { PendingWrite } from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import type { LabelDef, TrackerRow, TrackerSchema } from "@/tracker/types";
import { newUnderFor, shownSchema, unlisted } from "./shown-schema";

const schema = (labels: LabelDef[] = [...SEED_LABELS]): TrackerSchema => ({
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels,
  categories: [...SEED_CATEGORIES],
});
const row = (company: string, ...status: string[]): TrackerRow => ({
  ref: { key: rowKey(company, "Dev"), rowNumber: 2 },
  company,
  title: "Dev",
  status,
  extra: {},
});
const ACME = rowKey("Acme", "Dev");
const ZED = rowKey("Zed", "Dev");
const source = (
  pending?: PendingWrite[],
  rows = [row("Acme", "Applied"), row("Zed", "Applied")],
) => ({
  schema: schema(),
  rows,
  ...(pending === undefined ? {} : { pending }),
});

const move = (key: string, label: string, newUnder?: string): PendingWrite => ({
  id: key + label,
  type: "setStatus",
  key,
  label,
  attempts: 0,
  ...(newUnder === undefined ? {} : { newUnder }),
});
const add = (status: string, newUnder?: string): PendingWrite => ({
  id: "add",
  type: "insertRow",
  key: rowKey("Initech", "Dev"),
  fields: { company: "Initech", title: "Dev", status },
  attempts: 0,
  ...(newUnder === undefined ? {} : { newUnder }),
});
const undo = (
  key: string,
  removes?: string,
  previous = ["Applied"],
): PendingWrite => ({
  id: "undo" + key,
  type: "undoStatus",
  key,
  previous,
  updatedOn: "",
  attempts: 0,
  ...(removes === undefined ? {} : { removes }),
});

const added = (s: TrackerSchema | null) =>
  s?.labels.slice(SEED_LABELS.length) ?? [];
const PHONE = { label: "Phone screen", category: "In progress" };

describe("shownSchema", () => {
  it("is null without a snapshot or a schema", () => {
    expect(shownSchema(null)).toBeNull();
    expect(shownSchema({ schema: null, rows: [] })).toBeNull();
  });

  it("is the schema itself when nothing changes it", () => {
    const quiet = [
      source(),
      source([]),
      source([move(ACME, "Offer")]),
      source([move(ACME, "offer", "Closed")]),
      source([add("Offer", "Closed")]),
      source([add("", "Closed")]),
      source([undo(ACME)]),
      source([undo(ACME, "Phone screen")]),
    ];
    for (const s of quiet) expect(shownSchema(s)).toBe(s.schema);
  });

  it("adds the status of a waiting move after the tracker's own", () => {
    const s = source([move(ACME, "Phone screen", "In progress")]);
    const shown = shownSchema(s);
    expect(shown?.labels).toEqual([...SEED_LABELS, PHONE]);
    expect(shown?.categories).toBe(s.schema.categories);
    expect(s.schema.labels).toEqual(SEED_LABELS);
  });

  it("adds the status of a waiting add", () => {
    const s = source([add("Phone screen", "In progress")]);
    expect(added(shownSchema(s))).toEqual([PHONE]);
  });

  it("adds the status of an in-flight move, after the waiting ones", () => {
    const s = source([move(ACME, "Phone screen", "In progress")]);
    const shown = shownSchema(s, [move(ZED, "Trial day", "Offer")]);
    expect(added(shown)).toEqual([
      PHONE,
      { label: "Trial day", category: "Offer" },
    ]);
    expect(added(shownSchema(source(), [add("Referred", "")]))).toEqual([
      { label: "Referred", category: "" },
    ]);
  });

  it("adds the status of a written entry", () => {
    const written = {
      ...move(ACME, "Phone screen", "In progress"),
      written: true as const,
    };
    expect(added(shownSchema(source([written])))).toEqual([PHONE]);
  });

  it("adds a status of two changes once, and keeps it while one is left", () => {
    const first = move(ACME, "Phone screen", "In progress");
    const second = move(ZED, "phone  SCREEN", "Closed");
    expect(added(shownSchema(source([first, second])))).toEqual([PHONE]);
    expect(added(shownSchema(source([second])))).toEqual([
      { label: "phone  SCREEN", category: "Closed" },
    ]);
    // Refused: its entry is gone, and the status with it.
    expect(added(shownSchema(source([])))).toEqual([]);
  });

  it("writes the category as the tracker spells it, or none when it has no such one", () => {
    const s = source([
      move(ACME, "Phone screen", " in PROGRESS "),
      move(ZED, "Trial day", "Gone"),
    ]);
    expect(added(shownSchema(s))).toEqual([
      PHONE,
      { label: "Trial day", category: "" },
    ]);
  });

  it("drops the status that a waiting undo takes back", () => {
    const listed = { ...source(), schema: schema([...SEED_LABELS, PHONE]) };
    const s = { ...listed, pending: [undo(ACME, "phone screen")] };
    expect(shownSchema(s)?.labels).toEqual(SEED_LABELS);
    expect(shownSchema(listed, [undo(ACME, "Phone screen")])?.labels).toEqual(
      SEED_LABELS,
    );
  });

  it("is the schema itself after a waiting move that is undone", () => {
    const s = source([move(ACME, "Phone screen", "In progress")]);
    expect(shownSchema(s, [undo(ACME, "Phone screen")])).toBe(s.schema);
  });

  it("keeps an undone status that is not the last one", () => {
    const s = {
      ...source([undo(ACME, "Phone screen")]),
      schema: schema([
        ...SEED_LABELS,
        PHONE,
        { label: "Trial day", category: "" },
      ]),
    };
    expect(shownSchema(s)).toBe(s.schema);
  });

  it("keeps an undone status that another job has, also in its history", () => {
    const s = {
      ...source(
        [undo(ACME, "Phone screen")],
        [row("Acme", "Phone screen"), row("Zed", "phone screen", "Offer")],
      ),
      schema: schema([...SEED_LABELS, PHONE]),
    };
    expect(shownSchema(s)).toBe(s.schema);
  });

  it("keeps an undone status that the undone job goes back to having", () => {
    const s = {
      ...source([undo(ACME, "Phone screen", ["Phone screen", "Applied"])]),
      schema: schema([...SEED_LABELS, PHONE]),
    };
    expect(shownSchema(s)).toBe(s.schema);
  });

  it("does not count the row of the job that is undone", () => {
    const s = {
      ...source([undo(ACME, "Phone screen")], [row("Acme", "Phone screen")]),
      schema: schema([...SEED_LABELS, PHONE]),
    };
    expect(shownSchema(s)?.labels).toEqual(SEED_LABELS);
  });

  it.each([
    ["moves to it", move(ZED, "Phone screen", "In progress")],
    ["moves to it from the list", move(ZED, "phone screen")],
    ["is added with it", add("Phone screen", "In progress")],
  ])("keeps an undone status while another job %s", (_, other) => {
    const s = source([
      move(ACME, "Phone screen", "In progress"),
      other,
      undo(ACME, "Phone screen"),
    ]);
    expect(added(shownSchema(s))).toEqual([PHONE]);
  });

  it("adds an undone status again for a later change", () => {
    const s = {
      ...source([
        undo(ACME, "Phone screen"),
        move(ZED, "Phone screen", "In progress"),
      ]),
      schema: schema([...SEED_LABELS, PHONE]),
    };
    expect(shownSchema(s)?.labels).toEqual([...SEED_LABELS, PHONE]);
  });

  it("takes the category of the later change, which does not keep the undone status", () => {
    const s = {
      ...source([
        undo(ACME, "Phone screen"),
        move(ZED, "Phone screen", "Offer"),
      ]),
      schema: schema([...SEED_LABELS, PHONE]),
    };
    expect(shownSchema(s)?.labels).toEqual([
      ...SEED_LABELS,
      { label: PHONE.label, category: "Offer" },
    ]);
  });
});

describe("unlisted", () => {
  const s = { unknownLabels: ["Referred", "Phone screen"] };

  it("gives the sheet's own statuses without a category", () => {
    expect(unlisted(s, schema())).toEqual([
      { label: "Referred", category: "" },
      { label: "Phone screen", category: "" },
    ]);
  });

  it("leaves out what the shown list has", () => {
    const shown = schema([{ label: "phone SCREEN", category: "" }]);
    expect(unlisted(s, shown)).toEqual([{ label: "Referred", category: "" }]);
  });

  it("is empty without a snapshot, and complete without a list", () => {
    expect(unlisted(null, null)).toEqual([]);
    expect(unlisted(s, null)).toHaveLength(2);
  });
});

describe("newUnderFor", () => {
  const s = { schema: schema() };
  const shown = schema([
    ...SEED_LABELS,
    PHONE,
    { label: "Referred", category: "" },
  ]);

  it("gives the chosen category, also none and also for a listed status", () => {
    expect(newUnderFor(s, shown, "Trial day", "Offer")).toBe("Offer");
    expect(newUnderFor(s, shown, "Trial day", "")).toBe("");
    expect(newUnderFor(s, shown, "Offer", "Closed")).toBe("Closed");
  });

  it("gives nothing for a status the tracker has", () => {
    expect(newUnderFor(s, shown, " offer ")).toBeUndefined();
  });

  it("gives the category of a listed status that a waiting or in-flight Undo may take out", () => {
    const offer = SEED_LABELS.find((l) => l.label === "Offer")?.category;
    const undo: PendingWrite = {
      id: "u",
      type: "undoStatus",
      key: ACME,
      previous: ["Applied"],
      updatedOn: "",
      removes: "offer",
      attempts: 0,
    };
    expect(offer).toBeDefined();
    expect(newUnderFor({ ...s, pending: [undo] }, shown, "Offer")).toBe(offer);
    expect(newUnderFor({ ...s, pending: [undo] }, shown, "Saved")).toBe(
      undefined,
    );
    // Picked in a form before the Undo, and not offered any more.
    const without = schema(SEED_LABELS.filter((l) => l.label !== "Offer"));
    expect(newUnderFor({ ...s, pending: [undo] }, without, "Offer")).toBe(
      offer,
    );
  });

  it("gives nothing for a status that no list has", () => {
    expect(newUnderFor(s, shown, "Trial day")).toBeUndefined();
    expect(newUnderFor(s, shown, "")).toBeUndefined();
    expect(newUnderFor(null, null, "Trial day")).toBeUndefined();
  });

  it("gives the shown category of a status that waits", () => {
    expect(newUnderFor(s, shown, "phone screen")).toBe("In progress");
    expect(newUnderFor(s, shown, "Referred")).toBe("");
  });
});
