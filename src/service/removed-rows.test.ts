import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { RemovedDetail } from "@/tracker/details";
import { removedRows } from "./removed-rows";

const row = (name: string): RemovedDetail => ({
  name,
  value: "v",
  after: null,
  offset: 1,
  row: 1,
  twins: 0,
});
const keep = (id: string) =>
  removedRows.keep({ id, at: 1000, target: "a", removed: row(id) });
const find = (id: string, target = "a") => removedRows.find(id, target, 1000);

describe("removedRows", () => {
  beforeEach(() => fakeBrowser.reset());

  it("gives a row only to the tracker it was taken from", async () => {
    await keep("1");
    expect(await find("1")).toEqual(row("1"));
    expect(await find("1", "b")).toBeUndefined();
  });

  it("keeps the five newest rows", async () => {
    for (const id of ["1", "2", "3", "4", "5", "6"]) await keep(id);
    expect(await find("1")).toBeUndefined();
    expect(await find("2")).toEqual(row("2"));
    expect(await find("6")).toEqual(row("6"));
  });
});
