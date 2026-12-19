import { expect, it } from "vitest";
import { adapterById } from "./registry";
import { linkedinAdapter } from "./linkedin/adapter";

it("adapterById finds an adapter by id", () => {
  expect(adapterById("linkedin")).toBe(linkedinAdapter);
  expect(adapterById("nope")).toBeNull();
});
