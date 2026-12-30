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

  it("names a section of Settings after the view", () => {
    expect(hashOf("settings", "my-details")).toBe("#settings/my-details");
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

describe("sectionOfHash", () => {
  it("reads the section, in the Settings view", () => {
    const hash = hashOf("settings", "my-details");
    expect(sectionOfHash(hash)).toBe("my-details");
    expect(viewOfHash(hash)).toBe("settings");
  });

  it.each([
    "",
    "#settings",
    "#settings/",
    "#settings/unknown",
    "#settings/my-details/x",
    "#board/my-details",
    "#my-details",
  ])("is null for %j", (hash) => {
    expect(sectionOfHash(hash)).toBeNull();
  });

  it("an unknown section still addresses its view", () => {
    expect(viewOfHash("#settings/unknown")).toBe("settings");
    expect(viewOfHash("#board/unknown")).toBe("board");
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
