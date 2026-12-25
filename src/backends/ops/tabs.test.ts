import { describe, expect, it } from "vitest";
import { findTitle, pickMain } from "./tabs";

describe("tab titles", () => {
  it("picks the Tracker tab by name in any case, else the first", () => {
    expect(pickMain(["Notes", " TRACKER "])).toBe(" TRACKER ");
    expect(pickMain(["Jobs", "Statuses"])).toBe("Jobs");
    expect(pickMain([])).toBeUndefined();
  });
  it("finds a tab ignoring case and spaces", () => {
    expect(findTitle(["statuses "], "Statuses")).toBe("statuses ");
    expect(findTitle(["Status"], "Statuses")).toBeUndefined();
  });
});
