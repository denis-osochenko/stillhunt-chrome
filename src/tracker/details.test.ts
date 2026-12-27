import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  DETAIL_LIMITS,
  DETAILS_HEADER,
  DETAILS_TITLE,
  NAMELESS,
  NO_TAB,
  SEED_DETAIL_NAMES,
  UNDO_GONE,
  applyDetailChanges,
  cleanText,
  copied,
  detailColumns,
  detailsTable,
  gone,
  hasValue,
  nameError,
  notCopied,
  parseDetails,
  removed,
  restored,
  saved,
  shownDetails,
  taken,
  tooLong,
  type Detail,
  type DetailChange,
} from "./details";

const d = (name: string, value = ""): Detail => ({ name, value });
const seeds = SEED_DETAIL_NAMES.map((n) => d(n));
const set = (
  name: string,
  field: "name" | "value",
  text: string,
): DetailChange => ({ kind: "set", name, field, text });
const add = (name: string, value = ""): DetailChange => ({
  kind: "add",
  name,
  value,
});
const remove = (name: string): DetailChange => ({
  kind: "remove",
  name,
  undoId: "u",
});
const restore = (
  name: string,
  value: string,
  position: number,
): DetailChange => ({
  kind: "restore",
  row: { name, value, position, row: position + 1, cells: [] },
});

describe("the tab", () => {
  it("has the title, header, predefined names and limits of PRD §3 and §4", () => {
    expect(DETAILS_TITLE).toBe("My details");
    expect([...DETAILS_HEADER]).toEqual(["Name", "Value"]);
    expect([...SEED_DETAIL_NAMES]).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(DETAIL_LIMITS).toEqual({ name: 40, value: 500 });
    expect(detailsTable()).toEqual([
      ["Name", "Value"],
      ...SEED_DETAIL_NAMES.map((n) => [n, ""]),
    ]);
  });

  it("gives a new table each time", () => {
    const first = detailsTable();
    must(first[1])[0] = "changed";
    expect(detailsTable()[1]).toEqual(["Full name", ""]);
  });
});

describe("detailColumns", () => {
  it.each([
    ["the header as written", ["Name", "Value"], 0, 1],
    ["swapped", ["value", " NAME "], 1, 0],
    ["shifted by an extra column", ["Note", "Name", "Value"], 1, 2],
    ["the first of a repeated header", ["Name", "Value", "Name"], 0, 1],
    ["renamed", ["Label", "Value"], 0, 1],
    ["without Value", ["x", "Name"], 0, 1],
    ["empty", [], 0, 1],
  ])("%s", (_case, header, name, value) => {
    expect(detailColumns(header)).toEqual({ name, value });
  });
});

describe("parseDetails", () => {
  it("answers null for a missing or completely blank tab", () => {
    expect(parseDetails(undefined)).toBeNull();
    expect(parseDetails([])).toBeNull();
    expect(parseDetails([["", " "], [], [null]])).toBeNull();
  });

  it("answers an empty list for a tab with only its header", () => {
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
  });

  it("takes row 1 as the header whatever it says", () => {
    expect(
      parseDetails([
        ["Phone", "1"],
        ["Email", "a@b.c"],
      ]),
    ).toEqual([d("Email", "a@b.c")]);
  });

  it("skips nameless rows and counts the first of a repeated name", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        ["", "lost"],
        [" GitHub ", "first"],
        ["  ", "lost"],
        ["git  hub", "kept: another name"],
        ["GITHUB", "second"],
        ["\u200B", "invisible name"],
        ["Ｇｉｔ Ｈｕｂ", "full width of 'git hub'"],
      ]),
    ).toEqual([d("GitHub", "first"), d("git  hub", "kept: another name")]);
  });

  it("finds the columns by their header and keeps a value as stored", () => {
    expect(
      parseDetails([
        ["Mine", "Value", "Name"],
        ["x", "  spaced  ", "Email"],
        ["x", 48555, "Phone"],
        ["x", null, "Website"],
      ]),
    ).toEqual([
      d("Email", "  spaced  "),
      d("Phone", "48555"),
      d("Website", ""),
    ]);
  });
});

describe("values and names", () => {
  it("counts a value of only spaces as no value", () => {
    expect(hasValue(d("a", "  "))).toBe(false);
    expect(hasValue(d("a", ""))).toBe(false);
    expect(hasValue(d("a", " x "))).toBe(true);
  });

  it("cleans typed text to one trimmed line", () => {
    expect(cleanText("  a\r\nb\nc\rd  e \n")).toBe("a b c d  e");
  });

  it.each([
    ["blank", "  ", NAMELESS],
    ["only invisible characters", "\u200B", NAMELESS],
    ["another case", "github", "“GitHub” is already in the list."],
    ["extra spaces", "  linked   in ", "“Linked In” is already in the list."],
    ["full-width letters", "ＧｉｔＨｕｂ", "“GitHub” is already in the list."],
    ["a new name", "Git Hub", null],
  ])("refuses or takes a name: %s", (_case, name, error) => {
    expect(nameError(name, ["GitHub", "Linked In"])).toBe(error);
  });

  it("lets a row change the case of its own name, which is not among the others", () => {
    expect(nameError("GITHUB", ["Email"])).toBeNull();
  });
});

describe("applyDetailChanges", () => {
  const base = [d("Email", "a"), d("GitHub", "g")];

  it("leaves unknown details unknown", () => {
    expect(applyDetailChanges(undefined, [add("x")])).toBeUndefined();
    expect(applyDetailChanges(undefined, [])).toBeUndefined();
  });

  it("keeps null without a change and starts from the predefined names with one", () => {
    expect(applyDetailChanges(null, [])).toBeNull();
    expect(applyDetailChanges(null, [set("Phone", "value", "1")])).toEqual(
      seeds.map((x) => (x.name === "Phone" ? d("Phone", "1") : x)),
    );
    expect(applyDetailChanges(null, [add("Portfolio", "p")])).toEqual([
      ...seeds,
      d("Portfolio", "p"),
    ]);
    expect(applyDetailChanges(null, [remove("Email")])).toEqual(
      seeds.filter((x) => x.name !== "Email"),
    );
    expect(applyDetailChanges(null, [restore("Mine", "m", 0)])).toEqual([
      d("Mine", "m"),
      ...seeds,
    ]);
  });

  it("does each kind on a list and leaves the input as it was", () => {
    const input = structuredClone(base);
    expect(applyDetailChanges(input, [set("email", "value", "b")])).toEqual([
      d("Email", "b"),
      d("GitHub", "g"),
    ]);
    expect(applyDetailChanges(input, [set("Email", "name", "Mail")])).toEqual([
      d("Mail", "a"),
      d("GitHub", "g"),
    ]);
    expect(applyDetailChanges(input, [add("Phone", "1")])).toEqual([
      ...base,
      d("Phone", "1"),
    ]);
    expect(applyDetailChanges(input, [remove("GITHUB")])).toEqual([base[0]]);
    expect(applyDetailChanges(input, [restore("Phone", "1", 1)])).toEqual([
      base[0],
      d("Phone", "1"),
      base[1],
    ]);
    expect(applyDetailChanges(input, [restore("Phone", "1", 99)])).toEqual([
      ...base,
      d("Phone", "1"),
    ]);
    expect(input).toEqual(base);
  });

  it("works on an empty list", () => {
    expect(applyDetailChanges([], [add("a", "1")])).toEqual([d("a", "1")]);
    expect(applyDetailChanges([], [set("a", "value", "1")])).toEqual([]);
    expect(applyDetailChanges([], [remove("a")])).toEqual([]);
    expect(applyDetailChanges([], [restore("a", "1", 3)])).toEqual([
      d("a", "1"),
    ]);
  });

  it.each([
    ["a set of a name that is not there", set("Phone", "value", "1")],
    ["a remove of a name that is not there", remove("Phone")],
    ["an add of a name that is there", add("email", "z")],
    ["a restore of a name that is there", restore("EMAIL", "z", 1)],
    ["a rename to another detail's name", set("Email", "name", "github")],
    ["a rename to nothing", set("Email", "name", " ")],
  ])("skips %s", (_case, change) => {
    expect(applyDetailChanges(base, [change])).toEqual(base);
  });

  it("allows a rename that only changes the case", () => {
    expect(applyDetailChanges(base, [set("Email", "name", "EMAIL")])).toEqual([
      d("EMAIL", "a"),
      d("GitHub", "g"),
    ]);
  });

  it.each<[string, DetailChange[]]>([
    ["set and rename", [set("Email", "value", "b"), set("Email", "name", "M")]],
    ["add", [add("Phone", "1")]],
    ["remove", [remove("Email")]],
    ["restore", [restore("Phone", "1", 0)]],
    ["remove, then add again", [remove("Email"), add("Email", "new")]],
    ["add, then rename", [add("Phone", "1"), set("Phone", "name", "Mobile")]],
    [
      "restore, then rename",
      [restore("Phone", "1", 0), set("Phone", "name", "Mobile")],
    ],
    [
      "rename, then a new one under the old name, renamed too",
      [set("Email", "name", "A"), add("Email"), set("Email", "name", "B")],
    ],
  ])("gives the same list when applied twice: %s", (_case, changes) => {
    const once = applyDetailChanges(base, changes);
    expect(applyDetailChanges(once, changes)).toEqual(once);
  });
});

describe("shownDetails", () => {
  it("lays the waiting changes over the copy", () => {
    expect(
      shownDetails({
        details: [d("Email", "a")],
        pendingDetails: [{ change: set("Email", "value", "b") }],
      }),
    ).toEqual([d("Email", "b")]);
  });

  it("shows the predefined names for a missing tab and nothing when not known", () => {
    expect(shownDetails({ details: null })).toEqual(seeds);
    expect(shownDetails({ details: [] })).toEqual([]);
    expect(shownDetails({})).toBeUndefined();
    expect(
      shownDetails({ pendingDetails: [{ change: add("x") }] }),
    ).toBeUndefined();
  });
});

describe("messages", () => {
  it("are worded as the PRD and the LLD write them", () => {
    expect(NAMELESS).toBe("Give this detail a name.");
    expect(taken("GitHub")).toBe("“GitHub” is already in the list.");
    expect(gone("GitHub")).toBe("“GitHub” is no longer in your sheet.");
    expect(saved("GitHub")).toBe("GitHub saved.");
    expect(removed("GitHub")).toBe("GitHub removed.");
    expect(restored("GitHub")).toBe("GitHub put back.");
    expect(UNDO_GONE).toBe("This removal can't be undone any more.");
    expect(NO_TAB).toBe(
      "The My details tab is gone from your sheet, so the detail can't be put back.",
    );
    expect(copied("LinkedIn")).toBe("LinkedIn copied");
    expect(notCopied("LinkedIn")).toBe("Couldn't copy LinkedIn");
    expect(tooLong(40)).toBe("Use up to 40 characters.");
  });
});
