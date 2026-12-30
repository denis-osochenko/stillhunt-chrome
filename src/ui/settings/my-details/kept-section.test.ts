// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailRequest } from "@/service/contract/tracker-rpc";
import type { Services } from "@/ui/shared/services";
import { settled } from "@@/test/helpers/details-controller";
import {
  DETAILS,
  detailsSnap,
  fakeWorker,
  offline,
} from "@@/test/helpers/my-details";
import { must } from "@@/test/helpers/must";
import { fakeServices } from "@@/test/helpers/services";
import { openSection } from "./kept-section";

const taken = {
  code: "Duplicate",
  message: "“Site” is already in the list.",
} as const;

const elsewhere = detailsSnap(DETAILS, {
  source: { id: "sheet2", name: "Other" },
});
const pages: Array<{
  sections: Array<{ close: () => void }>;
  push: (s: TrackerSnapshot) => void;
}> = [];

/** A page whose section can be opened and closed, as going to the board and back does. */
function page() {
  const worker = fakeWorker();
  const subscribers = new Set<(s: TrackerSnapshot) => void>();
  const services = fakeServices({
    rpc: worker.rpc as unknown as Services["rpc"],
    snapshots: {
      read: vi.fn(),
      subscribe: (cb) => {
        subscribers.add(cb);
        return () => subscribers.delete(cb);
      },
    },
  });
  const sections: Array<{ close: () => void }> = [];
  const open = (s = detailsSnap()) => {
    const section = openSection(services, s, () => {});
    sections.push(section);
    return section;
  };
  const p = {
    sections,
    worker,
    subscribers,
    open,
    /** A new copy of the tracker while the section is off the screen. */
    push: (s: TrackerSnapshot) => subscribers.forEach((cb) => cb(s)),
    sent: () =>
      worker.rpc.mock.calls
        .filter(([m]) => m === "tracker.changeDetail")
        .map(([, p]) => p as DetailRequest),
    asks: () => {
      const e = new Event("beforeunload", { cancelable: true });
      dispatchEvent(e);
      return e.defaultPrevented;
    },
  };
  pages.push(p);
  return p;
}
type Page = ReturnType<typeof page>;
type Ctl = ReturnType<Page["open"]>["ctl"];
const row = (ctl: Ctl, name: string) =>
  must(ctl.rows.find((r) => r.name === name));
function edit(ctl: Ctl, id: number, field: "name" | "value", text: string) {
  ctl.type(id, field, text);
  ctl.leave(id, field, "row");
}
/** GitHub is being renamed offline, and has a value that waits for it. */
async function renaming(p: Page) {
  const s = p.open();
  p.worker.answers.push(offline());
  const { id } = row(s.ctl, "GitHub");
  edit(s.ctl, id, "name", "Git");
  await settled();
  edit(s.ctl, id, "value", "gh");
  const { id: change } = must(p.sent()[0]);
  return { ...s, id, change };
}
const renamed = (change: string) =>
  detailsSnap([...DETAILS.slice(0, 2), { name: "Git", value: "" }], {
    endedNames: [{ id: change }],
  });
/** A new detail with a value waits, then its name turns out to be taken. */
async function adding(p: Page) {
  const s = p.open();
  p.worker.answers.push(offline());
  s.ctl.add();
  const { id } = must(s.ctl.rows.at(-1));
  s.ctl.type(id, "name", "Site");
  edit(s.ctl, id, "value", "mine");
  await settled();
  const { id: change } = must(p.sent()[0]);
  return { ...s, id, change };
}
const refused = (change: string) =>
  detailsSnap([...DETAILS, { name: "Site", value: "theirs" }], {
    endedNames: [{ id: change, error: taken }],
    failed: [
      {
        id: change,
        type: "detail",
        key: "site",
        company: "Site",
        at: 1,
        error: taken,
      },
    ],
  });

/** Ends every section, also one that still keeps something: its tracker is gone. */
afterEach(() => {
  for (const { sections, push } of pages.splice(0)) {
    for (const s of sections) s.close();
    push(elsewhere);
  }
});

describe("while the user is on the board", () => {
  it("a value kept for a name goes out when the name is saved, then the section ends", async () => {
    const p = page();
    const { close, change } = await renaming(p);
    close();
    p.push(renamed(change));
    await settled();
    expect(p.sent()[1]?.change).toEqual({
      kind: "set",
      name: "Git",
      field: "value",
      text: "gh",
    });
    p.push(detailsSnap([{ name: "Git", value: "gh" }]));
    expect(p.subscribers.size).toBe(0);
  });

  it("what is kept is still there on the way back", async () => {
    const p = page();
    const { ctl, close, id } = await renaming(p);
    close();
    const again = p.open();
    expect(again.ctl).toBe(ctl);
    expect(row(again.ctl, "Git")).toMatchObject({ id, value: "gh" });
    expect(p.subscribers.size).toBe(0);
  });

  it("a refused new detail keeps its value and the reason until they are seen", async () => {
    const p = page();
    const { close, id, change } = await adding(p);
    close();
    p.push(refused(change));
    p.push(detailsSnap([...DETAILS, { name: "Site", value: "theirs" }]));
    const { ctl, close: leave } = p.open(
      detailsSnap([...DETAILS, { name: "Site", value: "theirs" }]),
    );
    expect(must(ctl.rows.find((r) => r.id === id))).toMatchObject({
      name: "Site",
      value: "mine",
      wrong: "name",
      error: taken.message,
    });
    expect(ctl.status).toContain(taken.message);
    // It stays until the user does something about it.
    leave();
    const later = p.open(detailsSnap([{ name: "Site", value: "theirs" }]));
    expect(later.ctl.rows.at(-1)).toMatchObject({
      value: "mine",
      error: taken.message,
    });
    later.ctl.remove(id);
    later.close();
    expect(p.subscribers.size).toBe(0);
  });

  it("text that was refused under its row is still there on the way back, with the reason", async () => {
    const p = page();
    const { ctl, close } = p.open();
    ctl.pointer(true); // the click on "Board" is not over when the section goes
    ctl.add();
    const { id } = must(ctl.rows.at(-1));
    ctl.type(id, "name", "Email");
    edit(ctl, id, "value", "a second address");
    const github = row(ctl, "GitHub").id;
    edit(ctl, github, "value", "x".repeat(501));
    close();
    const again = p.open();
    expect(again.ctl.rows.at(-1)).toMatchObject({
      name: "Email",
      value: "a second address",
      wrong: "name",
    });
    expect(row(again.ctl, "GitHub")).toMatchObject({
      value: "x".repeat(501),
      wrong: "value",
    });
    expect(p.sent()).toEqual([]);
    expect(p.asks()).toBe(true);
  });

  it("an empty new row does not stay", () => {
    const p = page();
    const { ctl, close } = p.open();
    ctl.add();
    close();
    expect(p.subscribers.size).toBe(0);
  });

  it("the reason of any other refused change waits to be seen too", async () => {
    const p = page();
    const { close, change } = await renaming(p);
    close();
    const failed = [
      {
        id: "x",
        type: "detail" as const,
        key: "email",
        company: "Email",
        at: 1,
        error: { code: "RowNotFound" as const, message: "Gone." },
      },
    ];
    p.push({ ...renamed(change), failed });
    await settled();
    expect(p.worker.acked).toEqual([["x"]]);
    const again = p.open(renamed(change));
    expect(again.ctl.status).toContain("Email");
  });

  it("nothing crosses to another tracker", async () => {
    const p = page();
    const { ctl, close } = await renaming(p);
    close();
    p.push(elsewhere);
    expect(p.subscribers.size).toBe(0);
    const again = p.open(elsewhere);
    expect(again.ctl).not.toBe(ctl);
    await settled();
    expect(p.sent()).toHaveLength(1);
  });
});

it("a section opened for another tracker starts anew, also before the page heard of it", async () => {
  const p = page();
  const { ctl, close } = await renaming(p);
  close();
  const again = p.open(elsewhere);
  expect(again.ctl).not.toBe(ctl);
  expect(again.ctl.rows.map((r) => r.name)).not.toContain("Git");
});

it("a section with nothing to keep starts anew", () => {
  const p = page();
  const { ctl, close } = p.open();
  close();
  expect(p.subscribers.size).toBe(0);
  const again = p.open();
  expect(again.ctl).not.toBe(ctl);
});

it("Chrome does not ask about the field the user is in: closing the page saves it", () => {
  const p = page();
  const { ctl } = p.open();
  const { id } = row(ctl, "GitHub");
  ctl.enter(id);
  ctl.type(id, "value", "gh");
  expect(p.asks()).toBe(false);
});

it("Chrome does not ask about text that a view-only tracker no longer shows", async () => {
  const p = page();
  const { ctl } = await renaming(p);
  expect(p.asks()).toBe(true);
  ctl.take(detailsSnap(DETAILS, { readOnly: true }));
  expect(p.asks()).toBe(false);
});

it("a text typed in the row that already shows the new name is kept", async () => {
  const p = page();
  const s = p.open();
  p.worker.answers.push(offline());
  const { id } = row(s.ctl, "GitHub");
  edit(s.ctl, id, "name", "Git");
  await settled();
  const { id: change } = must(p.sent()[0]);
  const list = [...DETAILS.slice(0, 2), { name: "Git", value: "theirs" }];
  // The sheet has it already, with a value of its own; the worker does not know yet.
  s.ctl.take(
    detailsSnap(list, {
      pendingDetails: [
        {
          id: change,
          change: { kind: "set", name: "GitHub", field: "name", text: "Git" },
        },
      ],
    }),
  );
  const twin = must(s.ctl.rows.find((r) => r.name === "Git" && r.id !== id));
  s.ctl.type(twin.id, "value", "typed");
  s.ctl.take(detailsSnap(list, { endedNames: [{ id: change }] }));
  expect(s.ctl.rows.filter((r) => r.name === "Git")).toMatchObject([
    { value: "typed" },
  ]);
});

it("Chrome asks before the page closes only while a text waits for a name", async () => {
  const p = page();
  const { close, change } = await renaming(p);
  expect(p.asks()).toBe(true);
  close();
  expect(p.asks()).toBe(true);
  p.push(renamed(change));
  expect(p.asks()).toBe(false);
});
