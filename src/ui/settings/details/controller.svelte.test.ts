import { describe, expect, it } from "vitest";
import {
  done,
  LIST,
  queued,
  refused,
  setup,
  snap,
} from "@@/test/helpers/details-section";

describe("the list", () => {
  it("shows the predefined names without values when the tab is missing", () => {
    const { c, names } = setup({ details: null });
    expect(names()).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(c.rows.every((r) => r.value === "")).toBe(true);
    expect(c.known).toBe(true);
  });

  it("is not known when this copy never read the tab", () => {
    expect(setup({ details: undefined }).c.known).toBe(false);
  });

  it("follows the sheet, but keeps what is being typed", () => {
    const { c, row, names } = setup();
    const phone = row("Phone");
    row("GitHub").value = "typing";
    c.update(
      snap({
        details: [
          { name: "GitHub", value: "other" },
          { name: "Phone", value: "0" },
        ],
      }),
    );
    expect(names()).toEqual(["GitHub", "Phone"]);
    expect(row("GitHub").value).toBe("typing");
    expect(row("Phone").value).toBe("0");
    expect(row("Phone").id).toBe(phone.id);
  });

  it("keeps a row with typed text that left the sheet, so that saving it can say why", async () => {
    const { c, row, type, answer, names } = setup();
    row("GitHub").value = "typing";
    c.update(snap({ details: LIST.slice(0, 1) }));
    expect(names()).toEqual(["Phone", "GitHub"]);
    type("GitHub", {});
    await answer(refused("RowNotFound", "“GitHub” is gone."));
    expect(names()).toEqual(["Phone"]);
    expect(c.problem).toBe("“GitHub” is gone.");
  });

  it("starts over when another tracker is connected", async () => {
    const { c, type, answer, names } = setup();
    type("Phone", { value: "1" });
    c.add().name = "Mine";
    c.update(
      snap({
        source: { name: "B", id: "sheet2" },
        details: [{ name: "Email", value: "" }],
      }),
    );
    expect(names()).toEqual(["Email"]);
    await answer(refused("Forbidden"));
    expect([c.status, c.problem]).toEqual(["", ""]);
  });
});

describe("saving", () => {
  it("sends only the value that changed, trimmed, and says so", async () => {
    const { c, type, answer, sent } = setup();
    const r = type("GitHub", { value: "  gh.test/b " });
    expect(sent()).toEqual([
      { type: "setDetail", name: "GitHub", value: "gh.test/b" },
    ]);
    expect(r.value).toBe("gh.test/b");
    expect(c.status).toBe("");
    await answer(done);
    expect(c.status).toBe("GitHub saved.");
  });

  it("sends nothing for an untouched row", () => {
    const { c, row, sent } = setup();
    c.commit(row("GitHub"));
    c.leave(row("Phone"));
    expect(sent()).toEqual([]);
  });

  it("sends the value before the rename, one after the other, and the next value under the new name", async () => {
    const { type, answer, sent } = setup();
    type("GitHub", { name: "GitLab", value: "gl" });
    expect(sent()).toHaveLength(1);
    await answer(done);
    await answer(done);
    type("GitLab", { value: "gl2" });
    expect(sent()).toEqual([
      { type: "setDetail", name: "GitHub", value: "gl" },
      { type: "renameDetail", name: "GitHub", to: "GitLab", value: "gl" },
      { type: "setDetail", name: "GitLab", value: "gl2" },
    ]);
  });

  it("keeps the row through a rename", async () => {
    const { c, row, type, answer } = setup();
    const { id } = row("GitHub");
    type("GitHub", { name: "GitLab" });
    await answer(done);
    c.update(
      snap({
        details: LIST.map((d) =>
          d.name === "GitHub" ? { ...d, name: "GitLab" } : d,
        ),
      }),
    );
    expect(row("GitLab").id).toBe(id);
  });

  it.each([
    ["  ", "Give this detail a name."],
    [" github ", "“GitHub” is already in the list."],
    ["x".repeat(41), "Too long: 40 characters at most."],
  ])("refuses the name %j and keeps the typed text", (name, text) => {
    const { type, sent } = setup();
    const r = type("Phone", { name, value: "new" });
    expect(r.error).toEqual({ field: "name", text });
    expect([r.name, r.value]).toEqual([name, "new"]);
    expect(sent()).toEqual([]);
  });

  it("refuses a value that is too long, and allows another case of the same name", () => {
    const { type, sent } = setup();
    expect(type("Phone", { value: "1".repeat(501) }).error?.field).toBe(
      "value",
    );
    type("GitHub", { name: "Github" });
    expect(sent()).toHaveLength(1);
  });

  it("clears the error once the text is right, also when it is back to what it was", () => {
    const { type } = setup();
    const r = type("Phone", { name: "" });
    expect(r.error).not.toBeNull();
    type("Phone", { name: "Phone" });
    expect(r.error).toBeNull();
  });

  it("keeps an error to itself when asked to be quiet", () => {
    const { c, row, sent } = setup();
    const r = row("Phone");
    r.name = "";
    c.commit(r, { quiet: true });
    expect(r.error).toBeNull();
    expect(sent()).toEqual([]);
  });

  it("says that an unreachable tracker gets the change later", async () => {
    const { c, type, answer } = setup();
    type("GitHub", { value: "b" });
    await answer(queued);
    expect(c.status).toMatch(/will be saved when the tracker is reachable/);
    expect(c.problem).toBe("");
  });

  it("a refused value keeps the typed text, and the next try sends it again", async () => {
    const { c, row, type, answer, sent } = setup();
    type("GitHub", { value: "b" });
    await answer(refused("Forbidden"));
    expect(c.problem).toMatch(/^Could not save: /);
    expect(row("GitHub").value).toBe("b");
    expect(row("GitHub").saved?.value).toBe("gh.test/a");
    c.commit(row("GitHub"));
    expect(sent()).toHaveLength(2);
    expect(c.problem).toBe("");
  });

  it("a name taken in the sheet meanwhile is an error of the row; what waited for it is not sent", async () => {
    const { c, row, type, answer, sent } = setup();
    type("GitHub", { name: "Blog" });
    type("Blog", { value: "b" });
    await answer(refused("Duplicate", "“Blog” is already in the list."));
    const r = row("GitHub");
    expect(r.error).toEqual({
      field: "name",
      text: "“Blog” is already in the list.",
    });
    expect([r.name, r.value]).toEqual(["Blog", "b"]);
    expect(r.saved).toEqual({ name: "GitHub", value: "gh.test/a" });
    expect(sent()).toHaveLength(1);
    expect(c.problem).toBe("");
  });

  it("shows changes refused while nobody waited, once, and acknowledges them", () => {
    const failure = (id: string) => ({
      id,
      error: { code: "RowNotFound" as const, message: "“A” is gone." },
    });
    const { c, rpc } = setup({
      failedDetails: [failure("1"), failure("2")] as never,
    });
    expect(c.problem).toBe("“A” is gone.");
    expect(rpc).toHaveBeenCalledWith("tracker.ackFailed", { ids: ["1", "2"] });
    c.update(snap({ failedDetails: [failure("1")] as never }));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("flush saves what is typed, without errors", () => {
    const { c, row, sent } = setup();
    row("Phone").value = "1";
    row("GitHub").name = "";
    c.flush();
    expect(sent()).toEqual([{ type: "setDetail", name: "Phone", value: "1" }]);
    expect(row("GitHub").error).toBeNull();
    expect(c.losesOnClose).toBe(false);
  });
});

describe("adding", () => {
  it("writes nothing until the new row has a name", async () => {
    const { c, answer, sent } = setup();
    const r = c.add();
    r.value = "v";
    c.commit(r);
    expect(r.error?.text).toBe("Give this detail a name.");
    expect(sent()).toEqual([]);
    r.name = "Blog";
    c.leave(r);
    expect(sent()).toEqual([{ type: "addDetail", name: "Blog", value: "v" }]);
    await answer(done);
    expect(c.status).toBe("Blog saved.");
    expect(c.rows.at(-1)?.id).toBe(r.id);
  });

  it("drops an empty new row when it is left, and reuses one that is still there", () => {
    const { c, names } = setup();
    const r = c.add();
    expect(c.add().id).toBe(r.id);
    c.leave(r);
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
  });

  it("a refused add leaves a new row with the typed text", async () => {
    const { c, answer, sent } = setup();
    const r = c.add();
    Object.assign(r, { name: "Blog", value: "v" });
    c.commit(r);
    await answer(refused("Forbidden"));
    expect(c.rows.at(-1)).toMatchObject({
      id: r.id,
      saved: null,
      name: "Blog",
      value: "v",
    });
    c.commit(r);
    expect(sent()).toHaveLength(2);
  });
});

describe("removing and Undo", () => {
  it("takes the row out at once and puts it back in its place", async () => {
    const { c, rpc, row, answer, names, sent } = setup();
    expect(c.remove(row("GitHub"))).toBe(true);
    expect(names()).toEqual(["Phone", "Website"]);
    expect(c.status).toBe("Removing GitHub…");
    await answer(done);
    expect(c.status).toBe("GitHub removed.");
    c.update(snap({ details: LIST.filter((d) => d.name !== "GitHub") }));
    expect(c.canUndo).toBe(true);
    c.undo();
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    expect(c.canUndo).toBe(false);
    const { id } = sent()[0] as { id: string };
    expect(rpc).toHaveBeenLastCalledWith("tracker.undoRemoveDetail", { id });
    await answer(done);
    expect(c.status).toBe("GitHub restored.");
  });

  it("Undo of a removal that is not sent yet needs no write", async () => {
    const { c, row, type, answer, names, sent } = setup();
    type("Phone", { value: "1" });
    c.remove(row("GitHub"));
    c.undo();
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    await answer(done);
    expect(sent()).toHaveLength(1);
  });

  it("the next change withdraws Undo", () => {
    const { c, row, type } = setup();
    c.remove(row("GitHub"));
    type("Phone", { value: "1" });
    expect(c.canUndo).toBe(false);
  });

  it("a refused removal brings the row back and says why", async () => {
    const { c, row, answer, names } = setup();
    c.remove(row("GitHub"));
    await answer(refused("Forbidden"));
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    expect(c.canUndo).toBe(false);
    expect(c.status).toBe("");
    expect(c.problem).toMatch(/^Could not save: /);
  });

  it("a refused Undo stays offered", async () => {
    const { c, row, answer, names } = setup();
    c.remove(row("GitHub"));
    await answer(done);
    c.update(snap({ details: LIST.filter((d) => d.name !== "GitHub") }));
    c.undo();
    await answer(refused("Forbidden"));
    expect(names()).toEqual(["Phone", "Website"]);
    expect(c.canUndo).toBe(true);
    expect(c.problem).toMatch(/^Could not save: /);
    c.undo();
    await answer(done);
    expect(c.status).toBe("GitHub restored.");
  });

  it("a new row is dropped without a write and without Undo", () => {
    const { c, sent } = setup();
    const r = c.add();
    r.name = "Blog";
    expect(c.remove(r)).toBe(false);
    expect(c.canUndo).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("a removal behind a refused rename takes out the detail under its old name", async () => {
    const { c, row, type, answer, names, sent } = setup();
    type("GitHub", { name: "Blog" });
    c.remove(row("Blog"));
    await answer(refused("Duplicate", "“Blog” is already in the list."));
    expect(sent().at(-1)).toMatchObject({
      type: "removeDetail",
      name: "GitHub",
    });
    expect(names()).toEqual(["Phone", "Website"]);
    await answer(done);
    expect(c.status).toBe("GitHub removed.");
    expect(c.canUndo).toBe(true);
  });

  it("a removal behind a refused add has nothing to take out", async () => {
    const { c, answer, names, sent } = setup();
    const r = c.add();
    r.name = "Blog";
    c.commit(r);
    c.remove(r);
    await answer(refused("Forbidden"));
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    expect(sent()).toHaveLength(1);
    expect(c.canUndo).toBe(false);
  });
});

describe("a view-only tracker", () => {
  it("accepts no change and drops what was typed", () => {
    const { c, row, names, sent } = setup();
    row("Phone").value = "typed";
    c.add();
    c.update(snap({ readOnly: true }));
    expect(c.writable).toBe(false);
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    expect(row("Phone").value).toBe("+48 555");
    c.commit(Object.assign(row("Phone"), { value: "x" }));
    expect(c.remove(row("GitHub"))).toBe(false);
    expect(sent()).toEqual([]);
  });
});
