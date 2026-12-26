import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { DETAIL_NAME_MAX, DETAIL_VALUE_MAX } from "@/tracker/details";
import { VALIDATORS } from "./validate";

function rejects(check: () => unknown): void {
  let caught: unknown;
  try {
    check();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(TrackerError);
  expect(caught).toMatchObject({ code: "BadRequest" });
}

describe("detail validators", () => {
  it("renameDetail trims both names and drops unknown fields", () => {
    expect(
      VALIDATORS["tracker.renameDetail"]({
        name: "  Email ",
        newName: " Work email ",
        extra: 1,
      }),
    ).toEqual({ name: "Email", newName: "Work email" });
  });

  it("renameDetail refuses an empty or too long new name", () => {
    rejects(() =>
      VALIDATORS["tracker.renameDetail"]({ name: "Email", newName: "   " }),
    );
    rejects(() =>
      VALIDATORS["tracker.renameDetail"]({
        name: "Email",
        newName: "x".repeat(DETAIL_NAME_MAX + 1),
      }),
    );
  });

  it("names are counted in characters, a 40 character name is accepted", () => {
    const name = "é".repeat(DETAIL_NAME_MAX);
    expect(VALIDATORS["tracker.addDetail"]({ name, value: "" }).name).toBe(
      name,
    );
    rejects(() =>
      VALIDATORS["tracker.addDetail"]({ name: name + "x", value: "" }),
    );
  });

  it("a shown name is not held to the 40 character limit", () => {
    const long = "x".repeat(DETAIL_NAME_MAX + 10);
    expect(VALIDATORS["tracker.removeDetail"]({ name: ` ${long} ` })).toEqual({
      name: long,
    });
    expect(
      VALIDATORS["tracker.setDetailValue"]({ name: long, value: "a" }),
    ).toEqual({ name: long, value: "a" });
  });

  it("a shown name must not be empty", () => {
    rejects(() => VALIDATORS["tracker.removeDetail"]({ name: " " }));
    rejects(() =>
      VALIDATORS["tracker.setDetailValue"]({ name: "", value: "" }),
    );
  });

  it("setDetailValue cleans the value to one line and accepts an empty one", () => {
    expect(
      VALIDATORS["tracker.setDetailValue"]({
        name: "Phone",
        value: "  +48 555\n010 199 \r\n",
      }),
    ).toEqual({ name: "Phone", value: "+48 555 010 199" });
    expect(
      VALIDATORS["tracker.setDetailValue"]({ name: "Phone", value: "" }),
    ).toEqual({ name: "Phone", value: "" });
  });

  it("a value is at most 500 characters after cleaning", () => {
    const ok = "a".repeat(DETAIL_VALUE_MAX);
    expect(
      VALIDATORS["tracker.addDetail"]({ name: "Notes", value: ` ${ok} ` }),
    ).toEqual({ name: "Notes", value: ok });
    rejects(() =>
      VALIDATORS["tracker.addDetail"]({
        name: "Notes",
        value: ok + "a",
      }),
    );
  });

  it("a value longer than the raw bound is refused before cleaning", () => {
    rejects(() =>
      VALIDATORS["tracker.setDetailValue"]({
        name: "Notes",
        value: "a".repeat(2001),
      }),
    );
  });

  it("refuses a non-string value or name", () => {
    rejects(() => VALIDATORS["tracker.setDetailValue"]({ name: 1, value: "" }));
    rejects(() => VALIDATORS["tracker.addDetail"]({ name: "A" }));
    rejects(() => VALIDATORS["tracker.removeDetail"](undefined));
  });

  it("removeDetail returns only the name", () => {
    expect(
      VALIDATORS["tracker.removeDetail"]({ name: "GitHub", value: "x" }),
    ).toEqual({ name: "GitHub" });
  });

  it("restoreDetail accepts after as null or a name", () => {
    expect(
      VALIDATORS["tracker.restoreDetail"]({
        name: "GitHub",
        value: "octo",
        after: null,
      }),
    ).toEqual({ name: "GitHub", value: "octo", after: null });
    expect(
      VALIDATORS["tracker.restoreDetail"]({
        name: "GitHub",
        value: "",
        after: " Email ",
      }),
    ).toEqual({ name: "GitHub", value: "", after: "Email" });
  });

  it("restoreDetail keeps a name and value longer than the typed limits: an undo puts back what the row held", () => {
    const name = "n".repeat(51);
    const value = "v".repeat(600);
    expect(
      VALIDATORS["tracker.restoreDetail"]({ name, value, after: null }),
    ).toEqual({ name, value, after: null });
  });

  it("removeDetail keeps a hand-entered name longer than the typed limit", () => {
    const name = "n".repeat(51);
    expect(VALIDATORS["tracker.removeDetail"]({ name })).toEqual({ name });
  });

  it("restoreDetail refuses an after that is neither a string nor null", () => {
    rejects(() =>
      VALIDATORS["tracker.restoreDetail"]({
        name: "GitHub",
        value: "",
        after: undefined,
      }),
    );
    rejects(() =>
      VALIDATORS["tracker.restoreDetail"]({
        name: "GitHub",
        value: "",
        after: 3,
      }),
    );
  });
});

describe("ui.openOptions validator", () => {
  it("accepts no params, and a section that is absent or my-details", () => {
    expect(VALIDATORS["ui.openOptions"](undefined)).toBeUndefined();
    expect(VALIDATORS["ui.openOptions"]({})).toEqual({});
    expect(VALIDATORS["ui.openOptions"]({ section: "my-details" })).toEqual({
      section: "my-details",
    });
  });

  it("drops unknown fields and refuses other sections", () => {
    expect(
      VALIDATORS["ui.openOptions"]({ section: "my-details", other: 1 }),
    ).toEqual({ section: "my-details" });
    rejects(() => VALIDATORS["ui.openOptions"]({ section: "appearance" }));
    rejects(() => VALIDATORS["ui.openOptions"]({ section: 1 }));
    rejects(() => VALIDATORS["ui.openOptions"](null));
  });
});
