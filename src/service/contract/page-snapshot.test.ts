import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { toneFromColour, toneKey } from "@/tracker/tone";
import type { TrackerRow } from "@/tracker/types";
import {
  onPageSnapshot,
  readPageSnapshot,
  toPageSnapshot,
} from "./page-snapshot";
import { writeSnapshot, type TrackerSnapshot } from "./snapshot";

const row: TrackerRow = {
  ref: { key: "k", rowNumber: 2 },
  company: "Acme",
  title: "Engineer",
  link: "https://example.com/job",
  status: ["Saved", "Applied"],
  addedOn: "2026-11-19",
  updatedOn: "2026-11-20",
  salary: "100k",
  notes: "secret",
  extra: { Referrer: "Bob" },
};

function snapshot(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "Tracker", id: "abc" },
    schema: null,
    rows: [row],
    unknownLabels: [],
    loadedAt: 42,
    stale: false,
    pendingWrites: 3,
    readOnly: false,
    ...over,
  };
}

describe("toPageSnapshot freshMinutes", () => {
  const schema = (freshHours?: string) =>
    ({
      columns: {},
      labels: [],
      categories: [],
      statusMode: "single",
      ...(freshHours === undefined ? {} : { settings: { freshHours } }),
    }) as unknown as TrackerSnapshot["schema"];

  it("is 1440 for a 24 hour window", () => {
    expect(
      toPageSnapshot(snapshot({ schema: schema("24") })).freshMinutes,
    ).toBe(1440);
  });

  it("is 720 with no schema, no settings or an invalid value", () => {
    expect(toPageSnapshot(snapshot()).freshMinutes).toBe(720);
    expect(toPageSnapshot(snapshot({ schema: schema() })).freshMinutes).toBe(
      720,
    );
    expect(
      toPageSnapshot(snapshot({ schema: schema("abc") })).freshMinutes,
    ).toBe(720);
  });
});

describe("toPageSnapshot", () => {
  it("keeps only company, title, status, addedOn", () => {
    const out = toPageSnapshot(snapshot());
    expect(out).toEqual({
      rows: [
        {
          company: "Acme",
          title: "Engineer",
          status: ["Saved", "Applied"],
          addedOn: "2026-11-19",
        },
      ],
      loadedAt: 42,
      freshMinutes: 720,
      tones: {},
    });
    expect(JSON.stringify(out)).not.toMatch(/secret|100k|example\.com|Bob/);
  });

  it("toPageSnapshot drops pending, failed, formulas and mainTabId", () => {
    const out = toPageSnapshot(
      snapshot({
        pending: [
          {
            id: "p",
            type: "setStatus",
            key: "k",
            label: "Applied",
            attempts: 0,
          },
        ],
        failed: [
          {
            id: "f",
            type: "setStatus",
            key: "k",
            company: "Acme",
            error: { code: "Conflict", message: "m" },
            at: 1,
          },
        ],
        mainTabId: 5,
        rows: [{ ...row, formulas: ["Salary"] }],
      }),
    );
    const text = JSON.stringify(out);
    for (const word of ["pending", "failed", "formulas", "mainTabId"])
      expect(text).not.toContain(word);
  });

  it("has nothing of My details, not even in a waiting or failed change (M14)", async () => {
    const MARK = "marker-value";
    const full = snapshot({
      details: [{ name: `${MARK}-name`, value: MARK }],
      pendingDetails: [
        {
          id: "p",
          change: { kind: "set", name: "Phone", field: "value", text: MARK },
        },
      ],
      endedNames: [{ id: "e", error: { code: "Duplicate", message: MARK } }],
      failed: [
        {
          id: "f",
          type: "detail",
          key: MARK,
          company: MARK,
          error: { code: "Duplicate", message: MARK },
          at: 1,
        },
      ],
    });
    expect(JSON.stringify(toPageSnapshot(full))).not.toContain(MARK);
    fakeBrowser.reset();
    await writeSnapshot(full);
    const session = await fakeBrowser.storage.session.get(null);
    expect(session).toHaveProperty("sh:page");
    expect(JSON.stringify(session)).not.toContain(MARK);
  });

  it("omits addedOn when absent and copies the status array", () => {
    const src = snapshot({ rows: [{ ...row, addedOn: undefined }] });
    const out = toPageSnapshot(src);
    expect(out.rows[0]).not.toHaveProperty("addedOn");
    expect(out.rows[0]?.status).not.toBe(row.status);
  });

  it("collapses the message of an Unknown error to the generic one", () => {
    const out = toPageSnapshot(
      snapshot({
        error: {
          code: "Unknown",
          message: "GET https://sheets.googleapis.com/v4/x secret failed",
        },
      }),
    );
    expect(out.error).toEqual({ code: "Unknown", message: "Request failed" });
  });

  it("hands on why a tracker file cannot be used", () => {
    const error = {
      code: "FileProblem",
      message: "Can't use it.",
      file: { reason: "unsupported", what: "too much data" },
    } as const;
    const out = toPageSnapshot(snapshot({ error }));
    expect(out.error).toEqual(error);
    expect(JSON.parse(JSON.stringify(out)).error).toEqual(error);
  });

  it("carries only the error code and message", () => {
    const out = toPageSnapshot(
      snapshot({
        rows: [],
        loadedAt: null,
        error: { code: "Offline", message: "down", current: { Notes: "x" } },
      }),
    );
    expect(out).toEqual({
      rows: [],
      loadedAt: null,
      freshMinutes: 720,
      tones: {},
      error: { code: "Offline", message: "down" },
    });
  });
});

describe("toPageSnapshot tones", () => {
  const schema = {
    columns: {},
    labels: [
      { label: "Applied", category: "Progress" },
      { label: "Rejected", category: "Closed" },
      { label: "Saved", category: "Plain" },
      { label: "Stray" },
      { label: "Bad colour", category: "Broken" },
    ],
    categories: [
      { name: "Progress", color: "#2e7d32" },
      { name: "Closed", color: "#c62828" },
      { name: "Plain" },
      { name: "Broken", color: "not a colour" },
    ],
    statusMode: "single",
  } as unknown as TrackerSnapshot["schema"];

  it("holds only labels whose category has a valid colour, keyed by folded label", () => {
    const { tones } = toPageSnapshot(snapshot({ schema }));
    expect(Object.keys(tones).sort()).toEqual(
      [toneKey("Applied"), toneKey("Rejected")].sort(),
    );
    expect(tones[toneKey("applied")]).toEqual(toneFromColour("#2e7d32"));
  });

  it("is empty without a schema and adds no row fields", () => {
    expect(toPageSnapshot(snapshot()).tones).toEqual({});
    const out = toPageSnapshot(snapshot({ schema }));
    expect(JSON.stringify(out)).not.toMatch(/secret|100k|example\.com|Bob/);
    expect(out.rows[0]).not.toHaveProperty("notes");
  });
});

describe("page snapshot store", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("sh:page holds no notes, salary, link or extra columns", async () => {
    await writeSnapshot(snapshot());
    const raw = (await fakeBrowser.storage.session.get("sh:page"))["sh:page"];
    expect(JSON.stringify(raw)).not.toMatch(/secret|100k|example\.com|Bob/);
    expect(await readPageSnapshot()).toEqual(toPageSnapshot(snapshot()));
    // The full snapshot never lands in session storage.
    expect(
      (await fakeBrowser.storage.session.get("sh:snapshot"))["sh:snapshot"],
    ).toBeUndefined();
  });

  it("reads null when missing or without a rows array", async () => {
    expect(await readPageSnapshot()).toBeNull();
    await fakeBrowser.storage.session.set({ "sh:page": { loadedAt: 1 } });
    expect(await readPageSnapshot()).toBeNull();
  });

  it("a stored copy without tones reads as empty tones", async () => {
    await fakeBrowser.storage.session.set({
      "sh:page": { rows: [], loadedAt: 1, freshMinutes: 720 },
    });
    expect((await readPageSnapshot())?.tones).toEqual({});
  });

  it("a stored copy without freshMinutes or tones reads as the 12 h window and empty tones", async () => {
    await fakeBrowser.storage.session.set({
      "sh:page": { rows: [], loadedAt: 1 },
    });
    const stored = await readPageSnapshot();
    expect(stored?.freshMinutes).toBe(720);
    expect(stored?.tones).toEqual({});
    const cb = vi.fn();
    const off = onPageSnapshot(cb);
    await fakeBrowser.storage.session.set({ "sh:page": { rows: [] } });
    off();
    expect(cb.mock.calls[0]?.[0]).toMatchObject({
      freshMinutes: 720,
      tones: {},
    });
  });

  it("onPageSnapshot watches session sh:page only", async () => {
    const cb = vi.fn();
    const off = onPageSnapshot(cb);
    await fakeBrowser.storage.local.set({ "sh:page": { rows: [] } });
    await writeSnapshot(snapshot());
    off();
    await writeSnapshot(snapshot({ loadedAt: 99 }));
    expect(cb.mock.calls).toEqual([[toPageSnapshot(snapshot())]]);
  });
});
