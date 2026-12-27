// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { APP_VIEWS } from "@/platform/app-page";
import { goTo, hashOf, sectionOfHash, viewOfHash } from "./app-view";

afterEach(() => {
  location.hash = "";
});

describe("hashOf", () => {
  it("names the board hash", () => {
    expect(hashOf("board")).toBe("#board");
  });

  it("names the settings hash", () => {
    expect(hashOf("settings")).toBe("#settings");
  });
});

describe("viewOfHash", () => {
  it("reads the board hash as the board view", () => {
    expect(viewOfHash("#board")).toBe("board");
  });

  it("reads the settings hash as the settings view", () => {
    expect(viewOfHash("#settings")).toBe("settings");
  });

  it("falls back to settings for an empty hash", () => {
    expect(viewOfHash("")).toBe("settings");
  });

  it("falls back to settings for any unknown hash", () => {
    expect(viewOfHash("#anything")).toBe("settings");
  });
});

describe("APP_VIEWS round-trip", () => {
  it.each(APP_VIEWS)("the $id view survives hashOf/viewOfHash", ({ id }) => {
    expect(viewOfHash(hashOf(id))).toBe(id);
  });
});

describe("goTo", () => {
  it("points the page at the view's hash", () => {
    goTo("settings");
    expect(location.hash).toBe("#settings");
  });
});

describe("a section in the hash (my-details HLD §7.3)", () => {
  it("does not change the view", () => {
    expect(viewOfHash("#settings/my-details")).toBe("settings");
    expect(viewOfHash("#board/my-details")).toBe("board");
  });

  it("is read for Settings only", () => {
    expect(sectionOfHash("#settings/my-details")).toBe("my-details");
    for (const hash of [
      "",
      "#settings",
      "#board",
      "#board/my-details",
      "#settings/other",
      "#settings/my-details/x",
    ])
      expect(sectionOfHash(hash), hash).toBeUndefined();
  });
});
