// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { detailsWorld } from "@@/test/helpers/details-world";
import { must } from "@@/test/helpers/must";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { createMyDetails } from "./controller.svelte";

const SEED = [
  ["Email", "a@b.test"],
  ["GitHub", "gh"],
  ["Phone", ""],
] as const;

function setup(details: Parameters<typeof detailsWorld>[0] = SEED) {
  const world = detailsWorld(details);
  const ctl = createMyDetails({ rpc: world.rpc, read: world.read });
  ctl.take(world.snapshot());
  const row = (name: string) =>
    must(ctl.rows.find((r) => r.saved?.name === name));
  const type = (name: string, field: "name" | "value", text: string) => {
    const r = row(name);
    r[field] = text;
    ctl.commit(r, "leave");
    return r;
  };
  const names = () => ctl.rows.map((r) => r.saved?.name ?? null);
  const said = (text: string | RegExp) =>
    until(() => expect(ctl.message).toMatch(text));
  return { world, ctl, row, type, names, said };
}

describe("the list", () => {
  it("shows the tab in its order, or the predefined names while there is none", () => {
    expect(setup().names()).toEqual(["Email", "GitHub", "Phone"]);
    expect(setup([]).names()).toEqual([]);
    const fresh = setup(null);
    expect(fresh.names()).toHaveLength(6);
    expect(fresh.world.changes).toEqual([]);
  });

  it("follows the sheet, but keeps text the user is typing", () => {
    const { world, ctl, row } = setup();
    row("GitHub").value = "typing";
    world.edit((t) => {
      t[1] = ["Email", "new@b.test"];
      t[2] = ["GitHub", "elsewhere"];
      t.push(["Blog", "b"]);
    });
    world.load();
    ctl.take(world.stored());
    expect(ctl.rows.map((r) => r.value)).toEqual([
      "new@b.test",
      "typing",
      "",
      "b",
    ]);
  });

  it("ignores a snapshot older than the newest one, and starts over for another tracker", () => {
    const { world, ctl, names } = setup();
    const old = world.stored();
    world.edit((t) => t.push(["Blog", "b"]));
    world.load();
    ctl.take(world.stored());
    ctl.take(old);
    expect(names()).toContain("Blog");
    ctl.take(
      settingsSnap({ source: { name: "Other", id: "s2" }, loadedAt: 0 }),
    );
    expect(names()).toHaveLength(6);
  });
});

describe("saving", () => {
  it("writes the one text that changed and says so", async () => {
    const { world, type, said } = setup();
    type("GitHub", "value", "  gh2 ");
    await said(/^GitHub saved\.$/);
    expect(world.changes).toEqual([
      { kind: "setValue", name: "GitHub", value: "gh2" },
    ]);
    expect(world.rows()[1]).toEqual(["GitHub", "gh2"]);
  });

  it("writes nothing for a text that did not change", () => {
    const { world, type } = setup();
    type("GitHub", "value", " gh ");
    expect(world.changes).toEqual([]);
  });

  it("Enter and then leaving the field is one write", async () => {
    const { world, ctl, row, said } = setup();
    const r = row("GitHub");
    r.value = "x";
    ctl.commit(r, "enter");
    ctl.commit(r, "leave");
    await said("GitHub saved.");
    ctl.commit(r, "leave");
    expect(world.changes).toHaveLength(1);
  });

  it("a rename keeps the row, and a write behind it uses the new name", async () => {
    const { world, ctl, row, said } = setup();
    const r = row("GitHub");
    const answer = world.pause();
    r.name = "Git";
    ctl.commit(r, "move");
    r.value = "x";
    ctl.commit(r, "leave");
    answer();
    await until(() => expect(world.rows()[1]).toEqual(["Git", "x"]));
    await said("Git saved.");
    expect(row("Git")).toBe(r);
    expect(world.changes).toEqual([
      { kind: "rename", name: "GitHub", to: "Git" },
      { kind: "setValue", name: "Git", value: "x" },
    ]);
  });

  it("a load that arrives before the answer to a rename does not replace the row", async () => {
    const { world, ctl, row, said } = setup();
    const r = row("GitHub");
    const answer = world.pause();
    r.name = "Git";
    ctl.commit(r, "leave");
    await Promise.resolve();
    world.edit((t) => (t[2] = ["Git", "gh"]));
    world.load();
    ctl.take(world.stored());
    expect(ctl.rows).toContain(r);
    world.edit((t) => (t[2] = ["GitHub", "gh"]));
    answer();
    await said("Git saved.");
    expect(ctl.rows).toHaveLength(3);
    expect(row("Git")).toBe(r);
  });

  it("refuses an empty name and a used one; the text stays and nothing is written", () => {
    const { world, type } = setup();
    const r = type("GitHub", "name", "  ");
    expect([r.error, r.wrong]).toEqual(["Give this detail a name.", "name"]);
    // Not even another text of the row, until the name is right.
    r.value = "x";
    type("GitHub", "name", " EMAIL ");
    expect(r.error).toBe("“Email” is already in the list.");
    expect(r.name).toBe("EMAIL");
    expect(world.changes).toEqual([]);
    type("GitHub", "name", "GitHub");
    expect(r.error).toBe("");
  });

  it("a detail that is gone from the sheet is named, and the list follows the sheet", async () => {
    const { world, type, names, said } = setup();
    world.edit((t) => t.splice(2, 1));
    type("GitHub", "value", "x");
    await said("“GitHub” is no longer in your sheet.");
    expect(names()).toEqual(["Email", "Phone"]);
  });

  it("a refused write keeps the text and gives the reason at the row; leaving again retries", async () => {
    const { world, ctl, type, said } = setup();
    world.refuse(new TrackerError("Forbidden", "x"));
    const r = type("GitHub", "value", "x");
    await until(() => expect(r.error).toMatch(/^Could not save: Google/));
    expect([r.value, r.wrong]).toEqual(["x", null]);
    world.refuse(null);
    ctl.commit(r, "leave");
    await said("GitHub saved.");
    expect(r.error).toBe("");
  });

  it("an RPC that throws is a refused write", async () => {
    const world = detailsWorld(SEED);
    const rpc = vi.fn(async () => {
      throw new Error("port closed");
    });
    const ctl = createMyDetails({ rpc: rpc as never, read: world.read });
    ctl.take(world.snapshot());
    const r = must(ctl.rows[0]);
    r.value = "x";
    ctl.commit(r, "leave");
    await until(() => expect(r.error).toMatch(/^Could not save: Something/));
  });
});

describe("a text with line breaks made in the sheet", () => {
  const LINES = [
    ["Home\naddress", "1 High St\nLondon"],
    ["Email", "a@b.test"],
  ] as const;

  it("shows on one line, and leaving the untouched row writes nothing", () => {
    const { world, ctl } = setup(LINES);
    const r = must(ctl.rows[0]);
    expect([r.name, r.value]).toEqual(["Home address", "1 High St London"]);
    ctl.commit(r, "move");
    ctl.commit(r, "enter");
    ctl.commit(r, "leave");
    expect(world.changes).toEqual([]);
    expect(ctl.message).toBe("");
  });

  it("a text typed and taken back is not a change", () => {
    const { world, ctl } = setup(LINES);
    const r = must(ctl.rows[0]);
    r.value = "1 High St London!";
    r.value = "1 High St London";
    ctl.commit(r, "leave");
    expect(world.changes).toEqual([]);
  });

  it("a rename leaves the value's line breaks, also when the row is left again", async () => {
    const { world, ctl, said } = setup(LINES);
    const r = must(ctl.rows[0]);
    r.name = "Address";
    ctl.commit(r, "enter");
    ctl.commit(r, "leave");
    await said("Address saved.");
    ctl.commit(r, "leave");
    await Promise.resolve();
    expect(world.changes).toEqual([
      { kind: "rename", name: "Home\naddress", to: "Address" },
    ]);
    expect(world.rows()[0]).toEqual(["Address", "1 High St\nLondon"]);
    expect(r.sent).toBeNull();
  });

  it("a changed value leaves the name's line breaks", async () => {
    const { world, ctl, said } = setup(LINES);
    const r = must(ctl.rows[0]);
    r.value = "2 High St";
    ctl.commit(r, "leave");
    await said("saved.");
    expect(world.rows()[0]).toEqual(["Home\naddress", "2 High St"]);
    expect(world.changes).toHaveLength(1);
  });

  it("the row follows the sheet", () => {
    const { world, ctl } = setup(LINES);
    world.edit((t) => (t[1] = ["Home\naddress", "3 High St\nLeeds"]));
    world.load();
    ctl.take(world.stored());
    expect(ctl.rows[0]?.value).toBe("3 High St Leeds");
  });

  it("Undo shows one line again and puts the line breaks back", async () => {
    const { world, ctl, said } = setup(LINES);
    ctl.remove(must(ctl.rows[0]));
    await said("removed.");
    const back = must(ctl.undo());
    expect([back.name, back.value]).toEqual([
      "Home address",
      "1 High St London",
    ]);
    await said("put back.");
    ctl.commit(back, "leave");
    expect(world.changes).toHaveLength(2);
    expect(world.rows()).toEqual(LINES.map((r) => [...r]));
  });
});

describe("adding", () => {
  it("writes a new row once it has a name, with its value after it", async () => {
    const { world, ctl, names, said } = setup();
    const r = ctl.add();
    expect(ctl.add()).toBe(r);
    ctl.commit(r, "move");
    expect(world.changes).toEqual([]);
    r.name = "Blog";
    ctl.commit(r, "move");
    r.value = "b";
    ctl.commit(r, "leave");
    await until(() => expect(world.rows().at(-1)).toEqual(["Blog", "b"]));
    await said("Blog saved.");
    expect(names()).toEqual(["Email", "GitHub", "Phone", "Blog"]);
    expect(ctl.rows.at(-1)).toBe(r);
  });

  it("a blank row disappears when left; one with only a value asks for the name", () => {
    const { world, ctl } = setup();
    const blank = ctl.add();
    ctl.commit(blank, "leave");
    expect(ctl.rows).not.toContain(blank);
    const r = ctl.add();
    r.value = "x";
    ctl.commit(r, "leave");
    expect(r.error).toBe("Give this detail a name.");
    ctl.dropBlank();
    expect(ctl.rows).toContain(r);
    ctl.remove(r);
    expect(ctl.rows).not.toContain(r);
    expect(world.changes).toEqual([]);
  });

  it("two new rows cannot take one name, even before the first is written", () => {
    const { ctl } = setup();
    const a = ctl.add();
    a.name = "Blog";
    ctl.commit(a, "leave");
    const b = ctl.add();
    b.name = "blog";
    ctl.commit(b, "leave");
    expect(b.error).toBe("“Blog” is already in the list.");
  });

  it("a refused add stays as a new row and can be sent again", async () => {
    const { world, ctl, said } = setup();
    world.refuse(new TrackerError("Forbidden", "x"));
    const r = ctl.add();
    r.name = "Blog";
    ctl.commit(r, "move");
    r.value = "b";
    ctl.commit(r, "leave");
    await until(() => expect(r.error).not.toBe(""));
    expect(ctl.rows.at(-1)).toBe(r);
    world.refuse(null);
    ctl.commit(r, "leave");
    await said("Blog saved.");
    expect(world.rows().at(-1)).toEqual(["Blog", "b"]);
  });
});

describe("removing", () => {
  it("takes the row out at once, and Undo puts it back in its place", async () => {
    const { world, ctl, row, names, said } = setup();
    ctl.remove(row("GitHub"));
    expect(names()).toEqual(["Email", "Phone"]);
    await said(/^GitHub removed\.$/);
    expect(world.rows()).toEqual([
      ["Email", "a@b.test"],
      ["Phone", ""],
    ]);
    expect(ctl.canUndo).toBe(true);
    const back = ctl.undo();
    expect(names()).toEqual(["Email", "GitHub", "Phone"]);
    expect(back?.value).toBe("gh");
    await said("GitHub put back.");
    expect(world.rows()).toEqual(SEED.map((r) => [...r]));
    expect(names()).toEqual(["Email", "GitHub", "Phone"]);
    expect(ctl.canUndo).toBe(false);
  });

  it("the next change ends Undo, also one that waited behind the removal", async () => {
    const { ctl, row, type, said } = setup();
    ctl.remove(row("GitHub"));
    type("Email", "value", "x");
    await said("Email saved.");
    expect(ctl.canUndo).toBe(false);
  });

  it("shows the repeat a removed row was hiding", async () => {
    const { ctl, row, said } = setup([...SEED, ["github", "second"]]);
    ctl.remove(row("GitHub"));
    await said("GitHub removed.");
    expect(ctl.rows.map((r) => r.value)).toContain("second");
  });

  it("a refused removal brings the row back with the reason", async () => {
    const { world, ctl, row, names } = setup();
    world.refuse(new TrackerError("Forbidden", "x"));
    const r = row("GitHub");
    ctl.remove(r);
    await until(() => expect(r.error).toMatch(/^Could not save/));
    expect(names()).toEqual(["Email", "GitHub", "Phone"]);
    expect(ctl.canUndo).toBe(false);
  });

  it("a refused Undo can be tried again", async () => {
    const { world, ctl, row, names, said } = setup();
    ctl.remove(row("GitHub"));
    await said("GitHub removed.");
    world.refuse(new TrackerError("Forbidden", "x"));
    ctl.undo();
    await said("Could not save");
    expect(names()).toEqual(["Email", "Phone"]);
    world.refuse(null);
    ctl.undo();
    await said("GitHub put back.");
    expect(world.rows()).toEqual(SEED.map((r) => [...r]));
  });
});

describe("while Google cannot be reached", () => {
  it("keeps showing a waiting change through loads that lack it, then takes the sheet's list", async () => {
    const { world, ctl, type, row, said } = setup();
    world.offline(true);
    const r = type("GitHub", "name", "Git");
    await said("It will be saved when the tracker is reachable again.");
    ctl.take(world.snapshot());
    expect(r.saved?.name).toBe("Git");
    expect(ctl.rows).toHaveLength(3);
    world.drain();
    ctl.take(world.stored());
    expect(row("Git")).toBe(r);
    expect(ctl.message).not.toContain("Could not");
  });

  it("says so when a waiting change was refused in the end", async () => {
    const { world, ctl, type, names, said } = setup();
    world.offline(true);
    type("GitHub", "value", "x");
    await said("Not saved yet");
    world.edit((t) => t.splice(2, 1));
    world.drain();
    ctl.take(world.stored());
    expect(ctl.message).toMatch(/^Could not save the change to GitHub\./);
    expect(names()).toEqual(["Email", "Phone"]);
  });

  it("Undo of a waiting removal takes it out of the queue", async () => {
    const { world, ctl, row, names, said } = setup();
    world.offline(true);
    ctl.remove(row("GitHub"));
    await said(/^GitHub removed\. Not saved yet/);
    ctl.undo();
    await said("GitHub put back.");
    world.drain();
    ctl.take(world.stored());
    expect(names()).toEqual(["Email", "GitHub", "Phone"]);
    expect(world.changes).toHaveLength(1);
  });

  it("Undo puts the row back when the waiting removal got through meanwhile", async () => {
    const { world, ctl, row, said } = setup();
    world.offline(true);
    ctl.remove(row("GitHub"));
    await said("GitHub removed.");
    world.drain();
    ctl.undo();
    await said("GitHub put back.");
    expect(world.rows()).toEqual(SEED.map((r) => [...r]));
  });

  it("a write whose load failed stays shown until a load succeeds", async () => {
    const world = detailsWorld(SEED);
    const before = world.stored();
    const ctl = createMyDetails({ rpc: world.rpc, read: async () => before });
    ctl.take(before);
    const r = must(ctl.rows[1]);
    r.value = "x";
    ctl.commit(r, "leave");
    await until(() => expect(ctl.message).toBe("GitHub saved."));
    ctl.take(before);
    expect(r.saved?.value).toBe("x");
  });
});
