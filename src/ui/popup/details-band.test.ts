import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { bandOf } from "./details-band";

const d = (name: string, value: string) => ({ name, value, row: 2 });

const connected = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { id: "sheet1", name: "My tracker" },
  schema: null,
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: 1,
  stale: false,
  pendingWrites: 0,
  ...over,
});
const authExpired = (over: Partial<TrackerSnapshot> = {}) =>
  connected({ error: { code: "AuthExpired", message: "x" }, ...over });
const readOnly = (over: Partial<TrackerSnapshot> = {}) =>
  connected({ readOnly: true, ...over });

/** my-details HLD §8, one test per row. */
describe("bandOf", () => {
  it("is hidden without a snapshot or a connected tracker", () => {
    expect(bandOf(null)).toEqual({ kind: "hidden" });
    expect(
      bandOf(connected({ backend: null, details: [d("Email", "a@b.c")] })),
    ).toEqual({ kind: "hidden" });
  });

  it("shows the details that have a value, in sheet order, with Edit", () => {
    expect(
      bandOf(
        connected({
          details: [
            d("Full name", "Alex"),
            d("Email", ""),
            d("Phone", "+48 555 010 199"),
          ],
        }),
      ),
    ).toEqual({
      kind: "copy",
      details: [d("Full name", "Alex"), d("Phone", "+48 555 010 199")],
      edit: true,
    });
  });

  it("shows the hint when no detail has a value or the copy has none", () => {
    expect(bandOf(connected({ details: [d("Email", "")] }))).toEqual({
      kind: "hint",
    });
    // A copy stored before this feature.
    expect(bandOf(connected({ details: undefined }))).toEqual({
      kind: "hint",
    });
  });

  it("when signed out, shows the values without Edit, or nothing", () => {
    expect(bandOf(authExpired({ details: undefined }))).toEqual({
      kind: "hidden",
    });
    expect(
      bandOf(authExpired({ details: [d("Email", "a@b.c")] })),
    ).toMatchObject({ kind: "copy", edit: false });
  });

  it("when read-only, shows the values without Edit, or nothing", () => {
    expect(bandOf(readOnly({ details: [d("Email", "")] }))).toEqual({
      kind: "hidden",
    });
    expect(bandOf(readOnly({ details: [d("Email", "a@b.c")] }))).toMatchObject({
      kind: "copy",
      edit: false,
    });
  });
});
